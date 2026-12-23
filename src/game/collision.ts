export type Aabb = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

export const PLAYER_RADIUS = 0.36;

const SKIN = 0.004;

export type MoveResult = {
  x: number;
  z: number;
  hitX: boolean;
  hitZ: boolean;
};

/**
 * Circle vs AABB, axes resolved separately so the player slides along walls
 * instead of sticking. `dx > 0` pushes out to the left face, `dx < 0` to the right.
 */
export function moveCircle(
  x: number,
  z: number,
  dx: number,
  dz: number,
  radius: number,
  walls: readonly Aabb[],
): MoveResult {
  let nx = x + dx;
  let hitX = false;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (z + radius <= w.minZ || z - radius >= w.maxZ) continue;
    if (nx + radius > w.minX && nx - radius < w.maxX) {
      if (dx > 0) nx = Math.min(nx, w.minX - radius - SKIN);
      else if (dx < 0) nx = Math.max(nx, w.maxX + radius + SKIN);
      else {
        const pushL = nx + radius - w.minX;
        const pushR = w.maxX - (nx - radius);
        nx += pushL < pushR ? -(pushL + SKIN) : pushR + SKIN;
      }
      hitX = true;
    }
  }

  let nz = z + dz;
  let hitZ = false;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (nx + radius <= w.minX || nx - radius >= w.maxX) continue;
    if (nz + radius > w.minZ && nz - radius < w.maxZ) {
      if (dz > 0) nz = Math.min(nz, w.minZ - radius - SKIN);
      else if (dz < 0) nz = Math.max(nz, w.maxZ + radius + SKIN);
      else {
        const pushN = nz + radius - w.minZ;
        const pushS = w.maxZ - (nz - radius);
        nz += pushN < pushS ? -(pushN + SKIN) : pushS + SKIN;
      }
      hitZ = true;
    }
  }

  return { x: nx, z: nz, hitX, hitZ };
}

/** Substep so a fast sprint cannot tunnel a thin hedge. */
export function movePlayer(
  x: number,
  z: number,
  dx: number,
  dz: number,
  walls: readonly Aabb[],
): MoveResult {
  const dist = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(dist / 0.18));
  let cx = x;
  let cz = z;
  let hitX = false;
  let hitZ = false;
  const sx = dx / steps;
  const sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    const hit = moveCircle(cx, cz, sx, sz, PLAYER_RADIUS, walls);
    cx = hit.x;
    cz = hit.z;
    hitX = hitX || hit.hitX;
    hitZ = hitZ || hit.hitZ;
  }
  return { x: cx, z: cz, hitX, hitZ };
}

export function overlapsCircle(x: number, z: number, radius: number, walls: readonly Aabb[]): boolean {
  const r2 = radius * radius;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const cx = Math.max(w.minX, Math.min(x, w.maxX));
    const cz = Math.max(w.minZ, Math.min(z, w.maxZ));
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < r2) return true;
  }
  return false;
}
