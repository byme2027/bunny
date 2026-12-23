import type { Aabb } from "@/game/collision";

export const COLS = 11;
export const ROWS = 11;
export const INNER = 3.8;
export const THICK = 0.72;
export const STRIDE = INNER + THICK;
export const GEM_COUNT = 8;

export type Dir = "n" | "e" | "s" | "w";

export type Cell = { n: boolean; e: boolean; s: boolean; w: boolean };

export type GridPoint = { x: number; z: number };

export type Block = Aabb & { kind: "hedge" | "post"; h: number; shade: number };

export type Maze = {
  w: number;
  h: number;
  seed: number;
  cells: Cell[];
  start: GridPoint;
  exit: GridPoint;
  gems: GridPoint[];
  blocks: Block[];
};

const OPP: Record<Dir, Dir> = { n: "s", s: "n", e: "w", w: "e" };
const DELTA: Record<Dir, [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  w: [-1, 0],
};
const DIRS: Dir[] = ["n", "e", "s", "w"];

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function cellCenter(cx: number, cz: number): GridPoint {
  return { x: cx * STRIDE + INNER / 2, z: cz * STRIDE + INNER / 2 };
}

/** Yaw whose forward (-sin, -cos) looks through an open wall. Prefers north. */
export function openYaw(cell: Cell): number {
  if (!cell.n) return 0;
  if (!cell.e) return -Math.PI / 2;
  if (!cell.s) return Math.PI;
  if (!cell.w) return Math.PI / 2;
  return 0;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j] as T;
    arr[j] = tmp as T;
  }
  return arr;
}

function opens(cell: Cell): number {
  return Number(!cell.n) + Number(!cell.e) + Number(!cell.s) + Number(!cell.w);
}

function buildBlocks(cells: Cell[], w: number, h: number, rng: () => number): Block[] {
  const blocks: Block[] = [];
  const posts = new Set<string>();

  const addPost = (px: number, pz: number) => {
    const key = `${px.toFixed(3)},${pz.toFixed(3)}`;
    if (posts.has(key)) return;
    posts.add(key);
    blocks.push({
      kind: "post",
      minX: px,
      maxX: px + THICK,
      minZ: pz,
      maxZ: pz + THICK,
      h: 2.9,
      shade: rng(),
    });
  };

  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const c = cells[z * w + x] as Cell;
      const x0 = x * STRIDE;
      const z0 = z * STRIDE;
      const x1 = x0 + INNER;
      const z1 = z0 + INNER;
      if (c.n) {
        blocks.push({
          kind: "hedge",
          minX: x0 - 0.04,
          maxX: x1 + 0.04,
          minZ: z0 - THICK,
          maxZ: z0,
          h: 2.15 + rng() * 0.4,
          shade: rng(),
        });
        addPost(x0 - THICK, z0 - THICK);
        addPost(x1, z0 - THICK);
      }
      if (c.w) {
        blocks.push({
          kind: "hedge",
          minX: x0 - THICK,
          maxX: x0,
          minZ: z0 - 0.04,
          maxZ: z1 + 0.04,
          h: 2.15 + rng() * 0.4,
          shade: rng(),
        });
        addPost(x0 - THICK, z0 - THICK);
        addPost(x0 - THICK, z1);
      }
      if (z === h - 1 && c.s) {
        blocks.push({
          kind: "hedge",
          minX: x0 - 0.04,
          maxX: x1 + 0.04,
          minZ: z1,
          maxZ: z1 + THICK,
          h: 2.15 + rng() * 0.4,
          shade: rng(),
        });
        addPost(x0 - THICK, z1);
        addPost(x1, z1);
      }
      if (x === w - 1 && c.e) {
        blocks.push({
          kind: "hedge",
          minX: x1,
          maxX: x1 + THICK,
          minZ: z0 - 0.04,
          maxZ: z1 + 0.04,
          h: 2.15 + rng() * 0.4,
          shade: rng(),
        });
        addPost(x1, z0 - THICK);
        addPost(x1, z1);
      }
    }
  }
  return blocks;
}

function farthest(cells: Cell[], w: number, h: number, from: GridPoint): GridPoint {
  const dist = new Int32Array(w * h).fill(-1);
  const q = [from.z * w + from.x];
  dist[q[0] as number] = 0;
  let best = q[0] as number;
  for (let qi = 0; qi < q.length; qi++) {
    const i = q[qi] as number;
    const x = i % w;
    const z = Math.floor(i / w);
    const cell = cells[i] as Cell;
    for (const dir of DIRS) {
      if (cell[dir]) continue;
      const nx = x + DELTA[dir][0];
      const nz = z + DELTA[dir][1];
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      const j = nz * w + nx;
      if (dist[j] !== -1) continue;
      dist[j] = dist[i] + 1;
      if (dist[j] > dist[best]) best = j;
      q.push(j);
    }
  }
  return { x: best % w, z: Math.floor(best / w) };
}

export function generateMaze(seed: number): Maze {
  const rng = mulberry32(seed);
  const w = COLS;
  const h = ROWS;
  const cells: Cell[] = Array.from({ length: w * h }, () => ({
    n: true,
    e: true,
    s: true,
    w: true,
  }));
  const seen = new Uint8Array(w * h);
  const stack = [0];
  seen[0] = 1;
  while (stack.length) {
    const i = stack[stack.length - 1] as number;
    const x = i % w;
    const z = Math.floor(i / w);
    const options: Dir[] = [];
    for (const dir of DIRS) {
      const nx = x + DELTA[dir][0];
      const nz = z + DELTA[dir][1];
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      if (seen[nz * w + nx]) continue;
      options.push(dir);
    }
    if (!options.length) {
      stack.pop();
      continue;
    }
    const dir = options[Math.floor(rng() * options.length)] as Dir;
    const nx = x + DELTA[dir][0];
    const nz = z + DELTA[dir][1];
    const j = nz * w + nx;
    const here = cells[i] as Cell;
    const there = cells[j] as Cell;
    here[dir] = false;
    there[OPP[dir]] = false;
    seen[j] = 1;
    stack.push(j);
  }

  const start = { x: 0, z: 0 };
  const exit = farthest(cells, w, h, start);
  const dead: GridPoint[] = [];
  const other: GridPoint[] = [];
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      if ((x === start.x && z === start.z) || (x === exit.x && z === exit.z)) continue;
      const cell = cells[z * w + x] as Cell;
      const point = { x, z };
      if (opens(cell) <= 1) dead.push(point);
      else other.push(point);
    }
  }
  const gems = [...shuffle(dead, rng), ...shuffle(other, rng)].slice(0, GEM_COUNT);
  const blocks = buildBlocks(cells, w, h, rng);
  return { w, h, seed, cells, start, exit, gems, blocks };
}

export function spawnOf(maze: Maze): { x: number; z: number; yaw: number } {
  const cell = maze.cells[maze.start.z * maze.w + maze.start.x] as Cell;
  const c = cellCenter(maze.start.x, maze.start.z);
  return { x: c.x, z: c.z, yaw: openYaw(cell) };
}
