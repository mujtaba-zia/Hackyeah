import * as THREE from "three";
import { seededUnit } from "./hash";

// Textures computed at start-up rather than shipped: each repeats without a
// seam, so a small one covers any surface.

type Field = (x: number, y: number) => number;

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

/** Smooth noise in 0..1 on a lattice that repeats every `period` cells. */
function tilingNoise(seed: number, period: number): Field {
  const lattice = new Float32Array(period * period);
  for (let index = 0; index < lattice.length; index += 1) lattice[index] = seededUnit(seed, index);
  const at = (x: number, y: number): number => lattice[wrap(y, period) * period + wrap(x, period)] ?? 0;
  return (x, y) => {
    const left = Math.floor(x);
    const top = Math.floor(y);
    const fx = x - left;
    const fy = y - top;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const upper = at(left, top) + (at(left + 1, top) - at(left, top)) * sx;
    const lower = at(left, top + 1) + (at(left + 1, top + 1) - at(left, top + 1)) * sx;
    return upper + (lower - upper) * sy;
  };
}

/**
 * Cells like cracked rock or foam, repeating every `period` cells: 0 on the
 * line between two cells, rising to 1 in the middle of one.
 */
function tilingCells(seed: number, period: number): Field {
  const points = new Float32Array(period * period * 2);
  for (let index = 0; index < points.length; index += 1) points[index] = seededUnit(seed, index);
  return (x, y) => {
    const cellX = Math.floor(x);
    const cellY = Math.floor(y);
    let nearest = Number.POSITIVE_INFINITY;
    let second = Number.POSITIVE_INFINITY;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const index = (wrap(cellY + dy, period) * period + wrap(cellX + dx, period)) * 2;
        const distance = Math.hypot(cellX + dx + (points[index] ?? 0) - x, cellY + dy + (points[index + 1] ?? 0) - y);
        if (distance < nearest) {
          second = nearest;
          nearest = distance;
        } else if (distance < second) second = distance;
      }
    }
    return Math.min(1, (second - nearest) * 1.6);
  };
}

/** Fills a square RGBA texture from four fields over 0..1, each returning 0..1. */
function bake(size: number, channels: readonly [Field, Field, Field, Field]): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const value = channels[channel as 0 | 1 | 2 | 3](x / size, y / size);
        data[offset + channel] = Math.round(THREE.MathUtils.clamp(value, 0, 1) * 255);
      }
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Surface detail for rock and turf, projected along the three axes by the
 * terrain material. Red and green are the slope of a cracked-stone relief (a
 * tangent-space normal), blue is its height (0 in a crack), and alpha is a
 * slow mottling for patchy colour.
 */
export function createTerrainDetailTexture(): THREE.DataTexture {
  const size = 256;
  const slabs = tilingCells(811, 5);
  const pebbles = tilingCells(823, 13);
  const grain = tilingNoise(829, 32);
  // The relief is worked out once per texel; its slopes are differences between neighbours, wrapping at the edges.
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      heights[y * size + x] = slabs(u * 5, v * 5) ** 0.55 * 0.72 + pebbles(u * 13, v * 13) ** 0.7 * 0.2 + grain(u * 32, v * 32) * 0.08;
    }
  }
  const height: Field = (u, v) => heights[wrap(Math.round(v * size), size) * size + wrap(Math.round(u * size), size)] ?? 0;
  const blotches = [tilingNoise(839, 3), tilingNoise(853, 7), tilingNoise(857, 16)] as const;
  const step = 1 / size;
  const relief = 3.2;
  return bake(size, [
    (u, v) => 0.5 - (height(u + step, v) - height(u - step, v)) * relief,
    (u, v) => 0.5 - (height(u, v + step) - height(u, v - step)) * relief,
    height,
    (u, v) => blotches[0](u * 3, v * 3) * 0.55 + blotches[1](u * 7, v * 7) * 0.3 + blotches[2](u * 16, v * 16) * 0.15,
  ]);
}

/**
 * What falling water is drawn from. Red: long streaks that run with the
 * current. Green: foam cells. Blue: fine sparkle. The water shader slides it
 * along the flow map.
 */
export function createWaterNoiseTexture(): THREE.DataTexture {
  const strands = [tilingNoise(877, 24), tilingNoise(881, 48)] as const;
  const stretch = [tilingNoise(883, 3), tilingNoise(887, 6)] as const;
  const foam = tilingCells(907, 7);
  const froth = tilingCells(911, 17);
  const sparkle = tilingNoise(919, 64);
  return bake(256, [
    (u, v) => (strands[0](u * 24, v * 3) * 0.6 + strands[1](u * 48, v * 6) * 0.4) * (0.55 + 0.45 * stretch[0](u * 3, v * 3)) + stretch[1](u * 6, v * 6) * 0.2,
    (u, v) => 1 - (foam(u * 7, v * 7) ** 0.5 * 0.7 + froth(u * 17, v * 17) ** 0.5 * 0.3),
    (u, v) => sparkle(u * 64, v * 64),
    () => 1,
  ]);
}

/**
 * A flow map: red and green are which way, and how fast, the current strays
 * from straight ahead at each place (0.5 is not at all). It is the curl of a
 * smooth field, so the water swirls and meanders without piling up anywhere.
 */
export function createFlowMapTexture(): THREE.DataTexture {
  const size = 64;
  const potential = [tilingNoise(929, 4), tilingNoise(937, 9)] as const;
  const field: Field = (u, v) => potential[0](u * 4, v * 4) + potential[1](u * 9, v * 9) * 0.35;
  const step = 1 / size;
  const swirl = 2.4;
  const texture = bake(size, [
    (u, v) => 0.5 + (field(u, v + step) - field(u, v - step)) * swirl,
    (u, v) => 0.5 - (field(u + step, v) - field(u - step, v)) * swirl,
    () => 0,
    () => 1,
  ]);
  texture.anisotropy = 1;
  return texture;
}
