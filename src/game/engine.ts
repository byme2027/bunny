import * as THREE from "three";
import { createSfx } from "@/game/audio";
import { movePlayer, overlapsCircle, type Aabb } from "@/game/collision";
import {
  COLS,
  GEM_COUNT,
  INNER,
  ROWS,
  STRIDE,
  THICK,
  cellCenter,
  generateMaze,
  spawnOf,
  type Block,
  type Maze,
} from "@/game/maze";

const WALK = 4.5;
const RUN = 6.7;
const RESPONSE = 16;
const PITCH_MAX = Math.PI / 2 - 0.12;
const LOOK_SENS = 0.00215;
const LOOK_TOUCH = 0.0056;
const STEP = 1 / 60;
const STORAGE_KEY = "honeycomb-hollow-v1";

const INK = "#243028";
const PAPER = "#f6efe2";
const LEAF = "#2e7d57";
const HONEY = "#e6a21a";
const CORAL = "#9d3828";

export type Phase = "start" | "play" | "pause" | "win";

export type Snapshot = {
  phase: Phase;
  timeMs: number;
  gems: number;
  gemTotal: number;
  bestMs: number | null;
  seed: number;
  muted: boolean;
  record: boolean;
  ready: boolean;
  error: string | null;
};

export type GameHooks = {
  onSnapshot: (snapshot: Snapshot) => void;
  onTime: (ms: number) => void;
};

export type MazeGame = {
  start: () => void;
  pause: () => void;
  resume: () => void;
  newMaze: (autoplay: boolean) => void;
  retry: (autoplay: boolean) => void;
  toggleMute: () => void;
  setStick: (strafe: number, forward: number) => void;
  setRunning: (on: boolean) => void;
  setTouchPlay: (on: boolean) => void;
  addLook: (dx: number, dy: number, touch?: boolean) => void;
  dispose: () => void;
};

type Save = { v: 1; bestMs: number | null; muted: boolean };

declare global {
  interface Window {
    __controlsTest?: {
      getYaw: () => number;
      getSpeed: () => number;
      getPos: () => { x: number; z: number };
      getPerf?: () => { calls: number; triangles: number; renderMs: number; simMs: number };
      setKeys: (codes: string[]) => void;
    };
  }
}

function loadSave(): Save {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { v: 1, bestMs: null, muted: false };
    const parsed = JSON.parse(raw) as Partial<Save>;
    return {
      v: 1,
      bestMs: typeof parsed.bestMs === "number" ? parsed.bestMs : null,
      muted: Boolean(parsed.muted),
    };
  } catch {
    return { v: 1, bestMs: null, muted: false };
  }
}

function readColor(name: string, fallback: string): THREE.Color {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (raw.startsWith("#") || raw.startsWith("rgb")) {
    try {
      return new THREE.Color(raw);
    } catch {
      /* use fallback */
    }
  }
  return new THREE.Color(fallback);
}

function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000_000);
}

export function preferTouchControls(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  return coarse || noHover || shortSide <= 560;
}

export function createGame(
  canvas: HTMLCanvasElement,
  minimap: HTMLCanvasElement,
  hooks: GameHooks,
): MazeGame {
  const audio = createSfx();
  const save = loadSave();
  audio.setMuted(save.muted);

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const paper = readColor("--color-paper", PAPER);
  const leaf = readColor("--color-leaf", LEAF);
  const honey = readColor("--color-honey", HONEY);
  const coral = readColor("--color-coral", CORAL);
  const ink = readColor("--color-ink", INK);

  const grass = leaf.clone().lerp(paper, 0.62);
  const cap = leaf.clone().lerp(paper, 0.42);
  const sand = paper.clone().lerp(honey, 0.16);
  const postColor = leaf.clone().offsetHSL(0, 0.04, -0.08);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
  } catch (err) {
    const error = err instanceof Error ? err.message : "WebGL unavailable";
    hooks.onSnapshot(emptySnap(error));
    return noopGame();
  }
  if (!renderer.getContext()) {
    hooks.onSnapshot(emptySnap("WebGL unavailable"));
    return noopGame();
  }

  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(paper, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = false;
  renderer.autoClear = true;

  const scene = new THREE.Scene();
  scene.background = paper;
  scene.fog = new THREE.Fog(paper, 34, 86);

  const camera = new THREE.PerspectiveCamera(68, 1, 0.12, 140);
  camera.position.set(0, 2.2, 3.55);

  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  const lookAt = new THREE.Vector3();

  const lamp = new THREE.PointLight(honey, 0.65, 9, 2);
  lamp.position.set(0, 1.35, 0);
  rig.add(lamp);

  const hemi = new THREE.HemisphereLight(paper, leaf, 0.72);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(paper, 1.35);
  const cx = (COLS * STRIDE) / 2;
  const cz = (ROWS * STRIDE) / 2;
  sun.position.set(cx + 16, 34, cz + 8);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = false;
  scene.add(sun);
  scene.add(sun.target);
  hemi.layers.enable(0);
  sun.layers.enable(0);
  lamp.layers.enable(0);

  const world = new THREE.Group();
  scene.add(world);

  const box = new THREE.BoxGeometry(1, 1, 1);
  const carrotColor = new THREE.Color("#e36a1c");
  const carrotGeo = new THREE.ConeGeometry(0.15, 0.55, 6);
  const leafGeo = new THREE.ConeGeometry(0.07, 0.26, 4);
  const sparkGeo = new THREE.OctahedronGeometry(0.07, 0);
  const dustGeo = new THREE.SphereGeometry(0.08, 5, 4);
  const cloudGeo = new THREE.IcosahedronGeometry(1, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1, 5);
  const coneGeo = new THREE.ConeGeometry(1.15, 2.3, 6);
  const groundGeo = new THREE.PlaneGeometry(170, 170);

  const hedgeMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const capMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const postMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const tileMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const groundMat = new THREE.MeshLambertMaterial({ color: grass, flatShading: true });
  const carrotMat = new THREE.MeshLambertMaterial({
    color: carrotColor,
    emissive: carrotColor,
    emissiveIntensity: 0.16,
    flatShading: true,
  });
  const leafTopMat = new THREE.MeshLambertMaterial({ color: leaf, flatShading: true });
  const sparkMat = new THREE.MeshLambertMaterial({
    color: carrotColor,
    emissive: carrotColor,
    emissiveIntensity: 0.55,
    flatShading: true,
  });
  const dustMat = new THREE.MeshLambertMaterial({
    color: paper.clone().lerp(new THREE.Color("#a67c52"), 0.62),
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    flatShading: true,
  });
  const coralMat = new THREE.MeshLambertMaterial({ color: coral, flatShading: true });
  const coreMat = new THREE.MeshLambertMaterial({
    color: honey,
    emissive: coral,
    emissiveIntensity: 0.7,
    flatShading: true,
  });
  const trunkMat = new THREE.MeshLambertMaterial({
    color: coral.clone().lerp(ink, 0.45),
    flatShading: true,
  });
  const treeMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const cloudMat = new THREE.MeshLambertMaterial({ color: paper, flatShading: true });
  const lanternMat = new THREE.MeshLambertMaterial({ color: coral, flatShading: true });
  const lanternGlow = new THREE.MeshLambertMaterial({
    color: honey,
    emissive: honey,
    emissiveIntensity: 0.95,
    flatShading: true,
  });

  const keepGeo = new Set<THREE.BufferGeometry>([
    box,
    carrotGeo,
    leafGeo,
    sparkGeo,
    dustGeo,
    cloudGeo,
    trunkGeo,
    coneGeo,
    groundGeo,
  ]);
  const keepMat = new Set<THREE.Material>([
    hedgeMat,
    capMat,
    postMat,
    tileMat,
    groundMat,
    carrotMat,
    leafTopMat,
    sparkMat,
    dustMat,
    coralMat,
    coreMat,
    trunkMat,
    treeMat,
    cloudMat,
    lanternMat,
    lanternGlow,
  ]);

  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, 0, cz);
  ground.receiveShadow = true;
  scene.add(ground);

  const lantern = new THREE.Group();
  const lanternBody = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.08), lanternMat);
  const lanternWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.02), lanternGlow);
  lanternWin.position.z = -0.045;
  const lanternCap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 0.1), lanternMat);
  lanternCap.position.y = 0.09;
  lantern.add(lanternBody, lanternWin, lanternCap);
  keepGeo.add(lanternBody.geometry);
  keepGeo.add(lanternWin.geometry);
  keepGeo.add(lanternCap.geometry);

  const furMat = new THREE.MeshLambertMaterial({
    color: paper.clone().lerp(new THREE.Color("#fff8ee"), 0.2),
    flatShading: true,
  });
  const bellyMat = new THREE.MeshLambertMaterial({
    color: paper.clone().lerp(honey, 0.12),
    flatShading: true,
  });
  const pinkMat = new THREE.MeshLambertMaterial({
    color: coral.clone().lerp(paper, 0.58),
    flatShading: true,
  });
  const eyeMat = new THREE.MeshLambertMaterial({ color: ink, flatShading: true });
  keepMat.add(furMat);
  keepMat.add(bellyMat);
  keepMat.add(pinkMat);
  keepMat.add(eyeMat);

  const bodyGeo = new THREE.SphereGeometry(0.32, 7, 6);
  const headGeo = new THREE.SphereGeometry(0.22, 7, 6);
  const earGeo = new THREE.CylinderGeometry(0.045, 0.062, 0.46, 5);
  const innerEarGeo = new THREE.CylinderGeometry(0.022, 0.032, 0.32, 4);
  const footGeo = new THREE.SphereGeometry(0.09, 5, 4);
  const eyeGeo = new THREE.SphereGeometry(0.038, 5, 4);
  const tailGeo = new THREE.SphereGeometry(0.09, 6, 5);
  const bellyGeo = new THREE.SphereGeometry(0.16, 6, 5);
  for (const geo of [bodyGeo, headGeo, earGeo, innerEarGeo, footGeo, eyeGeo, tailGeo, bellyGeo]) {
    keepGeo.add(geo);
  }

  const rabbit = new THREE.Group();
  const body = new THREE.Mesh(bodyGeo, furMat);
  body.scale.set(0.95, 0.78, 1.22);
  body.position.set(0, 0.46, 0.04);
  const belly = new THREE.Mesh(bellyGeo, bellyMat);
  belly.scale.set(1.05, 0.75, 0.85);
  belly.position.set(0, 0.4, -0.1);
  const head = new THREE.Mesh(headGeo, furMat);
  head.position.set(0, 0.8, -0.3);
  const earL = new THREE.Mesh(earGeo, furMat);
  earL.position.set(-0.09, 1.16, -0.28);
  earL.rotation.set(0.18, 0, 0.32);
  const earR = new THREE.Mesh(earGeo, furMat);
  earR.position.set(0.09, 1.16, -0.28);
  earR.rotation.set(0.18, 0, -0.32);
  const innerL = new THREE.Mesh(innerEarGeo, pinkMat);
  innerL.position.set(0, 0.02, -0.03);
  const innerR = new THREE.Mesh(innerEarGeo, pinkMat);
  innerR.position.set(0, 0.02, -0.03);
  earL.add(innerL);
  earR.add(innerR);
  const tail = new THREE.Mesh(tailGeo, bellyMat);
  tail.position.set(0, 0.5, 0.4);
  const footL = new THREE.Mesh(footGeo, furMat);
  footL.scale.set(1, 0.5, 1.45);
  footL.position.set(-0.11, 0.08, -0.14);
  const footR = new THREE.Mesh(footGeo, furMat);
  footR.scale.set(1, 0.5, 1.45);
  footR.position.set(0.11, 0.08, -0.14);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.08, 0.84, -0.48);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeR.position.set(0.08, 0.84, -0.48);
  const nose = new THREE.Mesh(eyeGeo, coralMat);
  nose.scale.set(0.7, 0.55, 0.7);
  nose.position.set(0, 0.74, -0.5);
  lantern.position.set(0.28, 0.38, -0.16);
  lantern.scale.setScalar(0.85);
  rabbit.add(body, belly, head, earL, earR, tail, footL, footR, eyeL, eyeR, nose, lantern);
  rig.add(rabbit);

  const clouds: { mesh: THREE.Mesh; speed: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const mesh = new THREE.Mesh(cloudGeo, cloudMat);
    mesh.position.set((i - 2) * 14 + cx, 16 + (i % 3) * 2.2, cz - 20 + (i % 2) * 18);
    mesh.scale.set(4.2 + (i % 3), 1.15, 2.6 + (i % 2));
    scene.add(mesh);
    clouds.push({ mesh, speed: 0.35 + i * 0.05 });
  }

  const keys = new Set<string>();
  const injected = new Set<string>();
  let stickX = 0;
  let stickY = 0;
  let stickSprint = false;
  let camFollow = 2.6;
  let running = false;
  let touchPlay = preferTouchControls();
  let phase: Phase = "start";
  let seed = randomSeed();
  let bestMs = save.bestMs;
  let muted = save.muted;
  let record = false;
  let timeMs = 0;
  let gems = 0;
  let x = 0;
  let z = 0;
  let prevX = 0;
  let prevZ = 0;
  let vx = 0;
  let vz = 0;
  let yaw = 0;
  let pitch = 0;
  let bob = 0;
  let prevBounce = 0;
  let visualT = 0;
  let acc = 0;
  let published = "";
  let hadLock = false;
  let disposed = false;
  let maze: Maze = generateMaze(seed);
  let walls: Aabb[] = [];
  let explored = new Uint8Array(COLS * ROWS);
  const gemList: { mesh: THREE.Object3D; x: number; z: number; taken: boolean; spin: number }[] = [];
  let core: THREE.Mesh | null = null;
  let exitX = 0;
  let exitZ = 0;
  const sparks: { mesh: THREE.Mesh; vx: number; vy: number; vz: number; life: number }[] = [];
  const dusts: {
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    max: number;
    land: boolean;
  }[] = [];
  const mapCtx = minimap.getContext("2d");
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  function persist() {
    const next: Save = { v: 1, bestMs, muted };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  function snapshot(): Snapshot {
    return {
      phase,
      timeMs,
      gems,
      gemTotal: GEM_COUNT,
      bestMs,
      seed,
      muted,
      record,
      ready: true,
      error: null,
    };
  }

  function publish() {
    const key = `${phase}|${gems}|${bestMs}|${seed}|${muted}|${record}`;
    hooks.onTime(timeMs);
    if (key === published) return;
    published = key;
    hooks.onSnapshot(snapshot());
  }

  function disposeNode(obj: THREE.Object3D) {
    obj.traverse((node) => {
      if (node instanceof THREE.InstancedMesh) node.dispose();
      if (node instanceof THREE.Mesh) {
        if (!keepGeo.has(node.geometry)) node.geometry.dispose();
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats) {
          if (!keepMat.has(mat)) mat.dispose();
        }
      }
    });
  }

  function clearWorld() {
    for (const child of [...world.children]) {
      world.remove(child);
      disposeNode(child);
    }
    for (const spark of sparks) scene.remove(spark.mesh);
    sparks.length = 0;
    for (const mote of dusts) scene.remove(mote.mesh);
    dusts.length = 0;
    gemList.length = 0;
    core = null;
  }

  function paintInstances(
    blocks: Block[],
    kind: Block["kind"],
    material: THREE.Material,
    yScale: (block: Block) => number,
    yPos: (block: Block) => number,
    tint: (block: Block) => THREE.Color,
    grow = 1,
  ) {
    const list = blocks.filter((block) => block.kind === kind);
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(box, material, list.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    list.forEach((block, index) => {
      const height = yScale(block);
      dummy.position.set(
        (block.minX + block.maxX) / 2,
        yPos(block),
        (block.minZ + block.maxZ) / 2,
      );
      dummy.scale.set((block.maxX - block.minX) * grow, height, (block.maxZ - block.minZ) * grow);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      mesh.setColorAt(index, tint(block));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    world.add(mesh);
  }

  function burst(atX: number, atY: number, atZ: number, count: number) {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(sparkGeo, i % 3 === 0 ? coralMat : sparkMat);
      mesh.position.set(atX, atY, atZ);
      scene.add(mesh);
      const angle = (i / count) * Math.PI * 2;
      sparks.push({
        mesh,
        vx: Math.cos(angle) * (0.8 + (i % 3) * 0.35),
        vy: 1.4 + (i % 4) * 0.35,
        vz: Math.sin(angle) * (0.8 + (i % 3) * 0.35),
        life: 0.7,
      });
    }
  }

  function puff(land: boolean) {
    if (dusts.length > 42) return;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const count = land ? 5 : 4;
    const max = land ? 0.32 : 0.24;
    for (let i = 0; i < count; i++) {
      const side = (i - (count - 1) / 2) * 0.12;
      const mesh = new THREE.Mesh(dustGeo, dustMat);
      mesh.position.set(
        rig.position.x - fx * 0.08 + rx * side,
        0.04,
        rig.position.z - fz * 0.08 + rz * side,
      );
      scene.add(mesh);
      const spread = (i / (count - 1) - 0.5) * (land ? 1.35 : 0.85);
      const kick = land ? 0.35 : 0.7;
      dusts.push({
        mesh,
        vx: -fx * kick + rx * spread,
        vy: land ? 0.28 + (i % 3) * 0.08 : 0.85 + (i % 2) * 0.2,
        vz: -fz * kick + rz * spread,
        life: max,
        max,
        land,
      });
    }
  }

  function reveal(cx: number, cz: number) {
    if (cx < 0 || cz < 0 || cx >= COLS || cz >= ROWS) return;
    explored[cz * COLS + cx] = 1;
    const cell = maze.cells[cz * COLS + cx];
    if (!cell) return;
    const dirs = [
      ["n", 0, -1],
      ["s", 0, 1],
      ["e", 1, 0],
      ["w", -1, 0],
    ] as const;
    for (const [dir, dx, dz] of dirs) {
      let px = cx;
      let pz = cz;
      while (px >= 0 && pz >= 0 && px < COLS && pz < ROWS) {
        const here = maze.cells[pz * COLS + px];
        if (!here || here[dir]) break;
        px += dx;
        pz += dz;
        if (px < 0 || pz < 0 || px >= COLS || pz >= ROWS) break;
        explored[pz * COLS + px] = 1;
      }
    }
  }

  function rebuild() {
    clearWorld();
    maze = generateMaze(seed);
    walls = maze.blocks;
    explored = new Uint8Array(COLS * ROWS);
    gems = 0;
    timeMs = 0;
    record = false;
    vx = 0;
    vz = 0;
    pitch = 0;
    const spawn = spawnOf(maze);
    x = spawn.x;
    z = spawn.z;
    prevX = x;
    prevZ = z;
    yaw = spawn.yaw;
    reveal(maze.start.x, maze.start.z);

    paintInstances(
      maze.blocks,
      "hedge",
      hedgeMat,
      (block) => block.h,
      (block) => block.h / 2,
      (block) => color.copy(leaf).offsetHSL(0, (block.shade - 0.5) * 0.1, (block.shade - 0.5) * 0.12),
    );
    paintInstances(
      maze.blocks,
      "hedge",
      capMat,
      () => 0.22,
      (block) => block.h - 0.08,
      (block) => color.copy(cap).offsetHSL(0, 0, (block.shade - 0.5) * 0.06),
      1.04,
    );
    paintInstances(
      maze.blocks,
      "post",
      postMat,
      (block) => block.h,
      (block) => block.h / 2,
      (block) => color.copy(postColor).offsetHSL(0, 0, (block.shade - 0.5) * 0.08),
    );

    const tileCount = COLS * ROWS;
    const tiles = new THREE.InstancedMesh(box, tileMat, tileCount);
    tiles.receiveShadow = true;
    let tileIndex = 0;
    for (let gz = 0; gz < ROWS; gz++) {
      for (let gx = 0; gx < COLS; gx++) {
        const x0 = gx * STRIDE;
        const z0 = gz * STRIDE;
        dummy.position.set(x0 + INNER / 2, 0.03, z0 + INNER / 2);
        dummy.scale.set(INNER - 0.16, 0.06, INNER - 0.16);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        tiles.setMatrixAt(tileIndex, dummy.matrix);
        tiles.setColorAt(tileIndex, (gx + gz) % 2 === 0 ? paper : sand);
        tileIndex += 1;
      }
    }
    tiles.instanceMatrix.needsUpdate = true;
    if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
    world.add(tiles);

    for (const gem of maze.gems) {
      const at = cellCenter(gem.x, gem.z);
      const mesh = new THREE.Group();
      const body = new THREE.Mesh(carrotGeo, carrotMat);
      body.rotation.x = Math.PI;
      body.rotation.z = 0.22;
      body.castShadow = true;
      const sprouts: [number, number, number, number, number, number][] = [
        [0.04, 0.34, 0, 0.2, 0, -0.55],
        [-0.07, 0.3, 0.03, -0.15, 0.4, 0.6],
        [0.02, 0.3, -0.06, 0.25, -0.3, 0.1],
      ];
      for (const [lx, ly, lz, rx, ry, rz] of sprouts) {
        const top = new THREE.Mesh(leafGeo, leafTopMat);
        top.position.set(lx, ly, lz);
        top.rotation.set(rx, ry, rz);
        top.castShadow = true;
        mesh.add(top);
      }
      mesh.add(body);
      mesh.position.set(at.x, 0.78, at.z);
      world.add(mesh);
      gemList.push({ mesh, x: at.x, z: at.z, taken: false, spin: Math.random() * Math.PI });
    }

    const exit = cellCenter(maze.exit.x, maze.exit.z);
    exitX = exit.x;
    exitZ = exit.z;
    const pavilion = new THREE.Group();
    pavilion.position.set(exit.x, 0, exit.z);
    const postGeo = new THREE.BoxGeometry(0.28, 4.15, 0.28);
    const corners = [
      [-0.9, -0.9],
      [0.9, -0.9],
      [0.9, 0.9],
      [-0.9, 0.9],
    ];
    for (const [px, pz] of corners) {
      const post = new THREE.Mesh(postGeo, coralMat);
      post.position.set(px, 2.08, pz);
      post.castShadow = true;
      pavilion.add(post);
    }
    const beamX = new THREE.BoxGeometry(2.08, 0.26, 0.26);
    const beamZ = new THREE.BoxGeometry(0.26, 0.26, 2.08);
    for (const pz of [-0.9, 0.9]) {
      const beam = new THREE.Mesh(beamX, coralMat);
      beam.position.set(0, 4.05, pz);
      beam.castShadow = true;
      pavilion.add(beam);
    }
    for (const px of [-0.9, 0.9]) {
      const beam = new THREE.Mesh(beamZ, coralMat);
      beam.position.set(px, 4.05, 0);
      beam.castShadow = true;
      pavilion.add(beam);
    }
    core = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 0), coreMat);
    core.position.y = 2.2;
    core.castShadow = true;
    pavilion.add(core);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.055, 4, 6), coralMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.08;
    pavilion.add(ring);
    world.add(pavilion);

    const rng = mulberry32Lite(seed ^ 0x9e3779b9);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, 16);
    const crowns = new THREE.InstancedMesh(coneGeo, treeMat, 16);
    trunks.castShadow = true;
    crowns.castShadow = true;
    for (let i = 0; i < 16; i++) {
      const angle = rng() * Math.PI * 2;
      const radius = Math.hypot(cx, cz) + 3.5 + rng() * 7;
      const tx = cx + Math.cos(angle) * radius;
      const tz = cz + Math.sin(angle) * radius;
      const height = 1.1 + rng() * 0.8;
      dummy.position.set(tx, height / 2, tz);
      dummy.scale.set(1, height, 1);
      dummy.rotation.set(0, rng() * 0.4, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(tx, height + 1.05, tz);
      dummy.scale.set(0.85 + rng() * 0.4, 0.9 + rng() * 0.35, 0.85 + rng() * 0.4);
      dummy.rotation.set(0, rng() * Math.PI, 0);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      crowns.setColorAt(i, color.copy(leaf).offsetHSL(0, (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.1));
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    world.add(trunks);
    world.add(crowns);
    publish();
  }

  function cellAt(wx: number, wz: number): { cx: number; cz: number } {
    return {
      cx: Math.min(COLS - 1, Math.max(0, Math.floor(wx / STRIDE))),
      cz: Math.min(ROWS - 1, Math.max(0, Math.floor(wz / STRIDE))),
    };
  }

  function held(code: string): boolean {
    return keys.has(code) || injected.has(code);
  }

  function axis(positive: string[], negative: string[]): number {
    let value = 0;
    if (positive.some(held)) value += 1;
    if (negative.some(held)) value -= 1;
    return value;
  }

  function finish() {
    record = bestMs == null || timeMs < bestMs;
    if (record) bestMs = timeMs;
    persist();
    phase = "win";
    vx = 0;
    vz = 0;
    publish();
    audio.win();
    burst(exitX, 1.6, exitZ, 22);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function step(dt: number) {
    if (phase !== "play") return;
    // Chase cam: rabbit stays centered. A turns left (+yaw), D turns right (−yaw).
    let steer = 0;
    if (held("KeyA") || held("ArrowLeft")) steer += 1;
    if (held("KeyD") || held("ArrowRight")) steer -= 1;
    steer -= stickX;
    if (steer > 1) steer = 1;
    else if (steer < -1) steer = -1;
    let throttle = axis(["KeyW", "ArrowUp"], ["KeyS", "ArrowDown"]) + stickY;
    if (throttle > 1) throttle = 1;
    else if (throttle < -1) throttle = -1;
    yaw += steer * 2.7 * dt;
    if (yaw > Math.PI) yaw -= Math.PI * 2;
    else if (yaw < -Math.PI) yaw += Math.PI * 2;
    const sprinting = running || stickY > 0.82 || held("ShiftLeft") || held("ShiftRight");
    const max = (sprinting ? RUN : WALK) * (throttle < 0 ? 0.62 : 1);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const wishX = fx * throttle;
    const wishZ = fz * throttle;
    const blend = 1 - Math.exp(-RESPONSE * dt);
    vx += (wishX * max - vx) * blend;
    vz += (wishZ * max - vz) * blend;

    prevX = x;
    prevZ = z;
    const moved = movePlayer(x, z, vx * dt, vz * dt, walls);
    x = moved.x;
    z = moved.z;
    if (moved.hitX) vx = 0;
    if (moved.hitZ) vz = 0;

    timeMs += dt * 1000;
    const here = cellAt(x, z);
    reveal(here.cx, here.cz);

    const pickupR = 0.9;
    for (const gem of gemList) {
      if (gem.taken) continue;
      const dx = gem.x - x;
      const dz = gem.z - z;
      if (dx * dx + dz * dz > pickupR * pickupR) continue;
      gem.taken = true;
      gem.mesh.visible = false;
      gems += 1;
      audio.pickup(gems);
      burst(gem.x, 0.8, gem.z, 8);
      publish();
    }

    if (timeMs > 800) {
      const dx = exitX - x;
      const dz = exitZ - z;
      if (dx * dx + dz * dz < 1.15 * 1.15) {
        finish();
        return;
      }
    }
    hooks.onTime(timeMs);
  }

  function paintMap() {
    if (!mapCtx) return;
    const rect = minimap.getBoundingClientRect();
    if (rect.width < 8) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.round(rect.width * dpr);
    if (minimap.width !== size || minimap.height !== size) {
      minimap.width = size;
      minimap.height = size;
    }
    const ctx = mapCtx;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = ink.getStyle();
    ctx.fillRect(0, 0, size, size);
    const pad = size * 0.08;
    const span = COLS * STRIDE + THICK;
    const inner = size - pad * 2;
    const toX = (wx: number) => pad + ((wx + THICK) / span) * inner;
    const toZ = (wz: number) => pad + ((wz + THICK) / span) * inner;

    ctx.fillStyle = paper.getStyle();
    for (let gz = 0; gz < ROWS; gz++) {
      for (let gx = 0; gx < COLS; gx++) {
        if (!explored[gz * COLS + gx]) continue;
        const x0 = gx * STRIDE;
        const z0 = gz * STRIDE;
        const px = toX(x0);
        const pz = toZ(z0);
        const pw = toX(x0 + INNER) - px;
        const ph = toZ(z0 + INNER) - pz;
        ctx.fillRect(px, pz, pw, ph);
      }
    }

    ctx.fillStyle = leaf.getStyle();
    for (const block of maze.blocks) {
      const mx = (block.minX + block.maxX) / 2;
      const mz = (block.minZ + block.maxZ) / 2;
      const near = cellAt(mx, mz);
      let show = false;
      for (let dz = -1; dz <= 1 && !show; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const gx = near.cx + dx;
          const gz = near.cz + dz;
          if (gx < 0 || gz < 0 || gx >= COLS || gz >= ROWS) continue;
          if (!explored[gz * COLS + gx]) continue;
          show = true;
          break;
        }
      }
      if (!show) continue;
      const px = toX(block.minX);
      const pz = toZ(block.minZ);
      ctx.fillRect(px, pz, Math.max(1, toX(block.maxX) - px), Math.max(1, toZ(block.maxZ) - pz));
    }

    for (const gem of gemList) {
      if (gem.taken) continue;
      const cell = cellAt(gem.x, gem.z);
      if (!explored[cell.cz * COLS + cell.cx]) continue;
      ctx.fillStyle = carrotColor.getStyle();
      ctx.beginPath();
      ctx.arc(toX(gem.x), toZ(gem.z), Math.max(2.5, size * 0.012), 0, Math.PI * 2);
      ctx.fill();
    }

    const exitCell = maze.exit;
    if (explored[exitCell.z * COLS + exitCell.x]) {
      ctx.strokeStyle = coral.getStyle();
      ctx.lineWidth = Math.max(2, size * 0.012);
      ctx.beginPath();
      ctx.arc(toX(exitX), toZ(exitZ), Math.max(4, size * 0.02), 0, Math.PI * 2);
      ctx.stroke();
    }

    const px = toX(prevX + (x - prevX) * (phase === "play" ? Math.min(1, acc / STEP) : 1));
    const pz = toZ(prevZ + (z - prevZ) * (phase === "play" ? Math.min(1, acc / STEP) : 1));
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(-yaw);
    ctx.fillStyle = coral.getStyle();
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.035);
    ctx.lineTo(size * 0.02, size * 0.028);
    ctx.lineTo(-size * 0.02, size * 0.028);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = paper.getStyle();
    ctx.font = `${Math.max(10, size * 0.07)}px Outfit, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("N", size / 2, pad * 0.72);
  }

  function resize() {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const shortSide = Math.min(width, height);
    const cap = shortSide <= 560 ? 1.35 : shortSide < 900 ? 1.6 : 2;
    renderer.setPixelRatio(Math.min(cap, window.devicePixelRatio || 1));
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.fov = camera.aspect < 0.9 ? 84 : 72;
    camera.updateProjectionMatrix();
  }

  function render(dt: number) {
    visualT += dt;
    const alpha = phase === "play" ? Math.min(1, acc / STEP) : 1;
    rig.position.set(prevX + (x - prevX) * alpha, 0, prevZ + (z - prevZ) * alpha);
    rig.rotation.y = yaw;
    const speed = Math.hypot(vx, vz);
    const moving = Math.min(1, speed / 2.4);
    if (!reduce) bob += dt * (phase === "play" ? 2.4 + moving * 7.5 : 1.5);
    const bounce = Math.abs(Math.sin(bob));
    const hop = reduce ? 0 : bounce * (0.035 + moving * 0.2);
    if (!reduce && phase === "play" && moving > 0.22) {
      if (prevBounce < 0.08 && bounce >= 0.08) {
        puff(false);
        audio.hop();
      }
      if (prevBounce >= 0.08 && bounce < 0.08) puff(true);
    }
    prevBounce = bounce;
    rabbit.position.y = hop;
    rabbit.rotation.x = moving * 0.22;
    const squash = reduce ? 1 : 1 - (1 - bounce) * moving * 0.16;
    const stretch = reduce ? 1 : 1 + (1 - bounce) * moving * 0.1;
    body.scale.set(0.95 * stretch, 0.78 * squash, 1.22 * stretch);
    const kick = Math.sin(bob * 2) * moving;
    footL.position.set(-0.11, 0.08 + Math.max(0, kick) * 0.16, -0.14 + kick * 0.18);
    footR.position.set(0.11, 0.08 + Math.max(0, -kick) * 0.16, -0.14 - kick * 0.18);
    footL.rotation.x = kick * 0.9;
    footR.rotation.x = -kick * 0.9;
    const idle = 1 - moving;
    const flop = (1 - bounce) * moving * 0.62 + Math.sin(visualT * 1.7) * 0.08 * idle;
    earL.rotation.x = 0.12 + flop;
    earR.rotation.x = 0.12 + flop * 0.92;
    earL.rotation.z = 0.32 + Math.sin(visualT * 2.1) * 0.06 * idle;
    earR.rotation.z = -0.32 - Math.sin(visualT * 2.1 + 0.4) * 0.06 * idle;
    tail.rotation.x = Math.sin(bob * 2) * 0.45 * (0.25 + moving);
    const lift = Math.min(2.35, Math.max(1.55, 1.82 + pitch * 0.4 + (2.7 - camFollow) * 0.22));
    const behindX = Math.sin(yaw);
    const behindZ = Math.cos(yaw);
    const ox = rig.position.x;
    const oz = rig.position.z;
    let clear = 0.48;
    for (let d = 0.48; d <= 2.7 + 0.001; d += 0.12) {
      if (overlapsCircle(ox + behindX * d, oz + behindZ * d, 0.38, walls)) break;
      clear = d;
    }
    if (clear < camFollow) camFollow = clear;
    else camFollow = THREE.MathUtils.damp(camFollow, clear, 7, dt);
    camera.position.set(0, lift, camFollow);
    lookAt.set(rig.position.x, 0.72 + hop * 0.35, rig.position.z);
    camera.lookAt(lookAt);
    lantern.rotation.z = THREE.MathUtils.damp(lantern.rotation.z, Math.sin(bob) * 0.15, 6, dt);

    if (!reduce) {
      for (const gem of gemList) {
        if (gem.taken) continue;
        gem.mesh.rotation.y = visualT * 0.8 + gem.spin;
        gem.mesh.position.y = 0.78 + Math.sin(visualT * 2 + gem.spin) * 0.07;
      }
      if (core) {
        core.rotation.y = visualT * 0.7;
        core.position.y = 2.2 + Math.sin(visualT * 2) * 0.1;
        coreMat.emissiveIntensity = 0.45 + Math.sin(visualT * 2.6) * 0.3;
      }
      for (const cloud of clouds) cloud.mesh.position.x += cloud.speed * dt;
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      if (!spark) continue;
      spark.life -= dt;
      if (spark.life <= 0) {
        scene.remove(spark.mesh);
        sparks.splice(i, 1);
        continue;
      }
      spark.vy -= dt * 3.2;
      spark.mesh.position.x += spark.vx * dt;
      spark.mesh.position.y += spark.vy * dt;
      spark.mesh.position.z += spark.vz * dt;
      const scale = Math.max(0.15, spark.life / 0.7);
      spark.mesh.scale.setScalar(scale);
    }

    for (let i = dusts.length - 1; i >= 0; i--) {
      const mote = dusts[i];
      if (!mote) continue;
      mote.life -= dt;
      if (mote.life <= 0) {
        scene.remove(mote.mesh);
        dusts.splice(i, 1);
        continue;
      }
      mote.vy -= dt * (mote.land ? 4.8 : 2.4);
      mote.mesh.position.x += mote.vx * dt;
      mote.mesh.position.y = Math.max(0.03, mote.mesh.position.y + mote.vy * dt);
      if (mote.mesh.position.y <= 0.031) mote.vy = 0;
      mote.mesh.position.z += mote.vz * dt;
      const t = mote.life / mote.max;
      const puffScale = t > 0.7 ? (1 - t) * 5 : t * (mote.land ? 1.55 : 1.05);
      mote.mesh.scale.set(puffScale, puffScale * (mote.land ? 0.32 : 0.55), puffScale);
    }

    paintMap();
    renderer.render(scene, camera);
  }

  function requestLock() {
    if (touchPlay) return;
    const target = canvas as HTMLCanvasElement & {
      requestPointerLock: (options?: { unadjustedMovement?: boolean }) => Promise<void> | void;
    };
    try {
      const pending = target.requestPointerLock({ unadjustedMovement: true });
      if (pending && typeof (pending as Promise<void>).then === "function") {
        void (pending as Promise<void>).catch(() => {
          try {
            canvas.requestPointerLock();
          } catch {
            /* drag-look remains available */
          }
        });
      }
    } catch {
      try {
        canvas.requestPointerLock();
      } catch {
        /* drag-look remains available */
      }
    }
  }

  function applyLook(dx: number, dy: number, touch = false) {
    if (phase !== "play") return;
    const cap = touch ? 72 : 180;
    if (dx > cap) dx = cap;
    else if (dx < -cap) dx = -cap;
    if (dy > cap) dy = cap;
    else if (dy < -cap) dy = -cap;
    const sens = touch ? LOOK_TOUCH : LOOK_SENS;
    yaw -= dx * sens * 0.85;
    pitch -= dy * sens * (touch ? 0.55 : 0.8);
    if (pitch > PITCH_MAX) pitch = PITCH_MAX;
    if (pitch < -PITCH_MAX) pitch = -PITCH_MAX;
    if (yaw > Math.PI) yaw -= Math.PI * 2;
    else if (yaw < -Math.PI) yaw += Math.PI * 2;
    lantern.rotation.z = THREE.MathUtils.clamp(lantern.rotation.z - dx * 0.0004, -0.25, 0.25);
  }

  let renderMs = 0;
  let simMs = 0;
  let last = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    audio.pump();
    const simStart = performance.now();
    if (phase === "play") {
      acc += dt;
      let guard = 0;
      while (acc >= STEP && guard < 4) {
        step(STEP);
        acc -= STEP;
        guard += 1;
      }
    } else {
      acc = 0;
      prevX = x;
      prevZ = z;
    }
    simMs = performance.now() - simStart;
    const renderStart = performance.now();
    render(dt);
    renderMs = performance.now() - renderStart;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat) {
      keys.add(event.code);
      return;
    }
    keys.add(event.code);
    if (phase === "play" && (event.code.startsWith("Arrow") || event.code === "Space")) {
      event.preventDefault();
    }
    if (event.code === "Escape" && phase === "play") {
      phase = "pause";
      vx = 0;
      vz = 0;
      audio.music(false);
      publish();
    }
    if ((event.code === "Enter" || event.code === "Space") && phase === "start") {
      event.preventDefault();
      begin();
    }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    keys.delete(event.code);
  };
  const onBlur = () => {
    keys.clear();
    stickX = 0;
    stickY = 0;
    stickSprint = false;
    running = false;
  };
  const onMouseMove = (event: MouseEvent) => {
    if (document.pointerLockElement !== canvas) return;
    applyLook(event.movementX, event.movementY);
  };
  let dragging = false;
  const onPointerDown = (event: PointerEvent) => {
    if (phase !== "play" || event.pointerType === "touch") return;
    if (event.button !== 0) return;
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
    if (document.pointerLockElement !== canvas) requestLock();
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging || document.pointerLockElement === canvas) return;
    applyLook(event.movementX, event.movementY);
  };
  const onPointerUp = () => {
    dragging = false;
  };
  const onLockChange = () => {
    if (touchPlay) return;
    const locked = document.pointerLockElement === canvas;
    if (locked) hadLock = true;
    if (!locked && hadLock && phase === "play") {
      phase = "pause";
      vx = 0;
      vz = 0;
      audio.music(false);
      publish();
    }
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onBlur);
  window.addEventListener("mousemove", onMouseMove);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointerlockchange", onLockChange);
  const observer = new ResizeObserver(() => resize());
  observer.observe(canvas);
  resize();
  rebuild();
  raf = requestAnimationFrame(frame);

  const qa =
    import.meta.env.DEV || new URLSearchParams(window.location.search).has("qa");
  if (qa) {
    window.__controlsTest = {
      getYaw: () => yaw,
      getSpeed: () => Math.hypot(vx, vz),
      getPos: () => ({ x, z }),
      getPerf: () => ({
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        renderMs: Math.round(renderMs),
        simMs: Math.round(simMs),
      }),
      setKeys: (codes) => {
        injected.clear();
        for (const code of codes) injected.add(code);
      },
    };
  }

  function begin() {
    if (phase === "win" || phase === "play") return;
    if (preferTouchControls()) touchPlay = true;
    audio.unlock();
    audio.music(true);
    phase = "play";
    publish();
    requestLock();
  }

  function go(nextSeed: number | null, autoplay: boolean) {
    hadLock = false;
    if (document.pointerLockElement) document.exitPointerLock();
    if (preferTouchControls()) touchPlay = true;
    if (nextSeed != null) seed = nextSeed;
    phase = autoplay ? "play" : "start";
    rebuild();
    if (autoplay) {
      audio.unlock();
      audio.music(true);
      requestLock();
    } else {
      audio.music(false);
    }
  }

  return {
    start: begin,
    pause() {
      if (phase !== "play") return;
      phase = "pause";
      vx = 0;
      vz = 0;
      audio.music(false);
      publish();
      if (document.pointerLockElement) document.exitPointerLock();
    },
    resume: begin,
    newMaze(autoplay) {
      go(randomSeed(), autoplay);
    },
    retry(autoplay) {
      go(null, autoplay);
    },
    toggleMute() {
      muted = !muted;
      audio.setMuted(muted);
      persist();
      publish();
    },
    setStick(strafe, forward) {
      stickX = Math.max(-1, Math.min(1, strafe));
      stickY = Math.max(-1, Math.min(1, forward));
      stickSprint = Math.hypot(stickX, stickY) > 0.84;
    },
    setRunning(on) {
      running = on;
    },
    setTouchPlay(on) {
      touchPlay = on;
      if (on && document.pointerLockElement) document.exitPointerLock();
    },
    addLook: applyLook,
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onBlur);
      window.removeEventListener("mousemove", onMouseMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointerlockchange", onLockChange);
      observer.disconnect();
      if (window.__controlsTest) delete window.__controlsTest;
      clearWorld();
      scene.remove(ground);
      for (const cloud of clouds) scene.remove(cloud.mesh);
      disposeNode(lantern);
      for (const geo of keepGeo) geo.dispose();
      for (const mat of keepMat) mat.dispose();
      renderer.dispose();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      audio.dispose();
    },
  };
}

function emptySnap(error: string): Snapshot {
  return {
    phase: "start",
    timeMs: 0,
    gems: 0,
    gemTotal: GEM_COUNT,
    bestMs: null,
    seed: 0,
    muted: false,
    record: false,
    ready: true,
    error,
  };
}

function noopGame(): MazeGame {
  const noop = () => {};
  return {
    start: noop,
    pause: noop,
    resume: noop,
    newMaze: noop,
    retry: noop,
    toggleMute: noop,
    setStick: noop,
    setRunning: noop,
    setTouchPlay: noop,
    addLook: noop,
    dispose: noop,
  };
}

function mulberry32Lite(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
