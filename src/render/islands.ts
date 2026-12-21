import * as THREE from "three";
import type { Health, Island } from "../../shared/types";
import type { RenderAssets } from "./assets";
import { seededRange, seededUnit } from "./hash";
import { SOLID_LAYER } from "./shading";

export interface IslandVisual {
  readonly group: THREE.Group;
  update(island: Island, health: Health): void;
  dispose(): void;
}

/** The grass surface sits a hair above y = 0. */
const TOP = 0.04;
const TAU = Math.PI * 2;

/**
 * How far the shore is from the island's centre at an angle, as a share of its
 * half-size: an uneven outline between 0.925 and 1 that reaches exactly 1 at
 * the four compass points, where bridges land.
 */
export function shoreShare(seed: number, angle: number): number {
  const wobble =
    0.5 * Math.sin(angle * 2 + seededRange(seed, 1, 0, TAU)) +
    0.3 * Math.sin(angle * 3 + seededRange(seed, 2, 0, TAU)) +
    0.2 * Math.sin(angle * 5 + seededRange(seed, 3, 0, TAU));
  const share = 0.96 + 0.035 * wobble;
  const port = Math.cos(angle * 2) ** 8;
  return share + (1 - share) * port;
}

/**
 * Rock as a pile of boulders: 0 in the cracks between them, 1 on their crowns.
 * One seeded point is scattered in every unit cell, and a place belongs to the
 * boulder whose point is nearest. Only the eight cells round the place are
 * searched: the nearest two points are almost always among them, and a miss
 * only moves a crack a little.
 */
export function boulders(seed: number, x: number, y: number, z: number): number {
  const cellX = Math.floor(x - 0.5);
  const cellY = Math.floor(y - 0.5);
  const cellZ = Math.floor(z - 0.5);
  let nearest = Number.POSITIVE_INFINITY;
  let second = Number.POSITIVE_INFINITY;
  for (let dz = 0; dz <= 1; dz += 1) {
    for (let dy = 0; dy <= 1; dy += 1) {
      for (let dx = 0; dx <= 1; dx += 1) {
        const cx = cellX + dx;
        const cy = cellY + dy;
        const cz = cellZ + dz;
        const cell = (seed ^ Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) >>> 0;
        const distance =
          (cx + seededUnit(cell, 0) - x) ** 2 + (cy + seededUnit(cell, 1) - y) ** 2 + (cz + seededUnit(cell, 2) - z) ** 2;
        if (distance < nearest) {
          second = nearest;
          nearest = distance;
        } else if (distance < second) second = distance;
      }
    }
  }
  return Math.min(1, (Math.sqrt(second) - Math.sqrt(nearest)) * 1.5) ** 0.6;
}

interface Palette {
  grass: readonly [THREE.Color, THREE.Color];
  lip: THREE.Color;
  turf: THREE.Color;
}

const DISTRICT_PALETTE: Palette = {
  grass: [new THREE.Color("#5fae52"), new THREE.Color("#7cc763")],
  lip: new THREE.Color("#9bd47a"),
  turf: new THREE.Color("#4c9447"),
};
const OUTSKIRTS_PALETTE: Palette = {
  grass: [new THREE.Color("#78a36d"), new THREE.Color("#8fb37d")],
  lip: new THREE.Color("#a6c492"),
  turf: new THREE.Color("#628a5c"),
};
const EARTH = [new THREE.Color("#a27a52"), new THREE.Color("#7a573b")] as const;
export const ROCK = [new THREE.Color("#a199ad"), new THREE.Color("#7f778f"), new THREE.Color("#585270")] as const;

/** Where the turf ends and the cliff begins. */
const CLIFF_TOP = -0.5;
/**
 * The cliff's outline from the turf down to just above its tip: how far out it
 * is, as a share of the shore's distance, at each share of the way down.
 */
const CLIFF: readonly (readonly [reach: number, fall: number])[] = [
  [0.985, 0],
  [0.94, 0.1],
  [0.84, 0.28],
  [0.62, 0.56],
  [0.36, 0.8],
  [0.12, 0.95],
];

/** How finely an island of a given half-size is cut, and how big its boulders are: a small island gets small rocks, not a few huge ones. */
function terrainGrain(half: number, depth: number): { around: number; rows: number; lump: number } {
  const pitch = THREE.MathUtils.clamp(half * 0.045, 0.32, 0.6);
  return {
    // A multiple of four puts a vertex at each bridge port.
    around: THREE.MathUtils.clamp(Math.round((TAU * half) / pitch / 4) * 4, 48, 192),
    rows: THREE.MathUtils.clamp(Math.round((depth * 1.25) / pitch), 12, 40),
    lump: THREE.MathUtils.clamp(half * 0.2, 1.5, 3.2),
  };
}

/**
 * One mesh per island: a flat grass top with a soft lip, a hem of turf, and
 * under it a cliff of earth and rock narrowing to a point far below. The cliff
 * is a fine grid pushed in and out by the boulder field, so its bumps are real
 * geometry: they catch light, cast shadows and show on the outline.
 */
function buildTerrain(island: Island): THREE.BufferGeometry {
  const half = island.size.x / 2;
  const seed = island.seed;
  const palette = island.kind === "outskirts" ? OUTSKIRTS_PALETTE : DISTRICT_PALETTE;
  // Deep enough to read as a floating rock from the camera's angle, whatever the island's size.
  const depth = Math.min(15, island.size.x * seededRange(seed, 63, 0.44, 0.56));
  const { around, rows, lump } = terrainGrain(half, depth);
  const shore: number[] = [];
  for (let index = 0; index < around; index += 1) shore.push(half * shoreShare(seed, (index / around) * TAU));

  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  let salt = 100;

  /** Adds a ring of vertices at a share of the shore distance and returns its first index. */
  function ring(share: number, y: number, tint: (index: number) => THREE.Color, sag = 0): number {
    const first = positions.length / 3;
    for (let index = 0; index < around; index += 1) {
      const angle = (index / around) * TAU;
      const reach = (shore[index] ?? half) * share;
      positions.push(Math.cos(angle) * reach, y - (sag === 0 ? 0 : seededRange(seed, salt + index, 0, sag)), Math.sin(angle) * reach);
      const colour = tint(index);
      colours.push(colour.r, colour.g, colour.b);
    }
    salt += 1000;
    return first;
  }

  function join(upper: number, lower: number): void {
    for (let index = 0; index < around; index += 1) {
      const next = (index + 1) % around;
      indices.push(upper + index, upper + next, lower + next, upper + index, lower + next, lower + index);
    }
  }

  const mixed = new THREE.Color();
  const grass = (index: number): THREE.Color =>
    mixed.copy(palette.grass[0]).lerp(palette.grass[1], seededRange(seed, salt + 7 * index, 0, 1));

  // Top: a fan from the centre, then flat rings out to a slightly lower, lighter lip.
  positions.push(0, TOP, 0);
  colours.push(palette.grass[1].r, palette.grass[1].g, palette.grass[1].b);
  let previous = ring(0.3, TOP, grass);
  for (let index = 0; index < around; index += 1) indices.push(0, previous + ((index + 1) % around), previous + index);
  for (const share of [0.58, 0.8, 0.93]) {
    const next = ring(share, TOP, grass);
    join(previous, next);
    previous = next;
  }
  const lip = ring(1, TOP - 0.07, () => palette.lip);
  join(previous, lip);

  // The hem of turf starts on its own vertices, so it meets the grass and the cliff in hard lines.
  const turfTop = ring(1, TOP - 0.07, () => palette.turf);
  const turfBottom = ring(1.005, -0.55, () => palette.turf, 0.12);
  join(turfTop, turfBottom);

  // The cliff: earth under the turf, then rock darkening towards the tip.
  const swell = lump * 0.3;
  const tone = new THREE.Color();
  const rock = new THREE.Color();
  const firstRow = positions.length / 3;
  for (let row = 0; row < rows; row += 1) {
    const along = (row / rows) * (CLIFF.length - 1);
    const from = CLIFF[Math.floor(along)] ?? [0, 1];
    const to = CLIFF[Math.floor(along) + 1] ?? [0, 1];
    const blend = along - Math.floor(along);
    const reachShare = from[0] + (to[0] - from[0]) * blend;
    const fall = from[1] + (to[1] - from[1]) * blend;
    const y = CLIFF_TOP - (depth + CLIFF_TOP) * fall;
    // Bumps grow in from nothing under the turf, and settle towards the tip so it stays a point.
    const envelope = THREE.MathUtils.smoothstep(fall, 0, 0.1) * (1 - 0.45 * THREE.MathUtils.smoothstep(fall, 0.75, 1));
    // They push outwards near the top and more and more downwards underneath.
    const tilt = 0.15 + 0.75 * fall;
    tone.copy(EARTH[0]).lerp(EARTH[1], Math.min(1, fall / 0.12));
    if (fall < 0.5) rock.copy(ROCK[0]).lerp(ROCK[1], fall / 0.5);
    else rock.copy(ROCK[1]).lerp(ROCK[2], (fall - 0.5) / 0.5);
    tone.lerp(rock, THREE.MathUtils.smoothstep(fall, 0.03, 0.16));
    for (let index = 0; index < around; index += 1) {
      const angle = (index / around) * TAU;
      const reach = (shore[index] ?? half) * reachShare;
      const x = Math.cos(angle) * reach;
      const z = Math.sin(angle) * reach;
      const relief =
        0.72 * boulders(seed, x / lump, y / lump, z / lump) +
        0.28 * boulders(seed + 1, x / (lump * 0.42), y / (lump * 0.42), z / (lump * 0.42));
      const push = swell * envelope * (relief - 0.45);
      positions.push(x + Math.cos(angle) * Math.cos(tilt) * push, y - Math.sin(tilt) * push, z + Math.sin(angle) * Math.cos(tilt) * push);
      // Darker in the cracks: the look of depth even from too far away for the light to show it.
      const shade = 0.42 + 0.58 * relief;
      colours.push(tone.r * shade, tone.g * shade, tone.b * shade);
    }
    if (row > 0) join(firstRow + (row - 1) * around, firstRow + row * around);
  }
  const lastRow = firstRow + (rows - 1) * around;
  const tip = positions.length / 3;
  positions.push(seededRange(seed, 70, -0.6, 0.6), -depth, seededRange(seed, 71, -0.6, 0.6));
  colours.push(ROCK[2].r * 0.7, ROCK[2].g * 0.7, ROCK[2].b * 0.7);
  for (let index = 0; index < around; index += 1) indices.push(lastRow + index, lastRow + ((index + 1) % around), tip);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The material of every island and of the rock ledges under its waterfalls.
 * Vertex colours say what the ground is; a small relief texture, projected
 * along all three axes and blended by which way the surface faces, gives it
 * cracks and grain that never stretch down a cliff the way a texture wrapped
 * round the island would.
 */
export function createTerrainMaterial(detail: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.terrainDetail = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vTerrainPosition;\nvarying vec3 vTerrainNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTerrainPosition = position;\nvTerrainNormal = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        uniform sampler2D terrainDetail;
        uniform mat3 normalMatrix;
        varying vec3 vTerrainPosition;
        varying vec3 vTerrainNormal;`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        vec3 terrainFacing = pow( abs( normalize( vTerrainNormal ) ), vec3( 4.0 ) );
        terrainFacing /= terrainFacing.x + terrainFacing.y + terrainFacing.z;
        vec4 terrainSide = texture2D( terrainDetail, vTerrainPosition.zy * 0.21 );
        vec4 terrainFlat = texture2D( terrainDetail, vTerrainPosition.xz * 0.21 );
        vec4 terrainFront = texture2D( terrainDetail, vTerrainPosition.xy * 0.21 );
        vec4 terrainSample = terrainSide * terrainFacing.x + terrainFlat * terrainFacing.y + terrainFront * terrainFacing.z;
        vec3 terrainBump =
          terrainFacing.x * vec3( 0.0, terrainSide.g - 0.5, terrainSide.r - 0.5 ) +
          terrainFacing.y * vec3( terrainFlat.r - 0.5, 0.0, terrainFlat.g - 0.5 ) +
          terrainFacing.z * vec3( terrainFront.r - 0.5, terrainFront.g - 0.5, 0.0 );
        // Grass above, earth and rock below the turf's hem.
        float terrainRock = smoothstep( -0.25, -0.75, vTerrainPosition.y );
        diffuseColor.rgb *= mix( 0.84 + 0.32 * terrainSample.a, ( 0.48 + 0.66 * terrainSample.b ) * ( 0.8 + 0.4 * terrainSample.a ), terrainRock );`,
      )
      .replace(
        "#include <normal_fragment_begin>",
        /* glsl */ `#include <normal_fragment_begin>
        normal = normalize( normal + normalMatrix * terrainBump * ( 2.6 * terrainRock ) );`,
      );
  };
  return material;
}

export function createIslandVisual(initial: Island, initialHealth: Health, assets: RenderAssets): IslandVisual {
  const group = new THREE.Group();
  group.name = `island:${initial.id}`;
  const terrain = new THREE.Mesh(buildTerrain(initial), assets.terrainMaterial);
  terrain.castShadow = true;
  terrain.receiveShadow = true;
  terrain.layers.enable(SOLID_LAYER);
  // A band of colour just under the grass: it shows all the way round the shore of an island that needs attention.
  const halo = new THREE.Mesh(assets.discGeometry, assets.haloMaterials.bad);
  halo.position.y = -0.3;
  halo.renderOrder = 2;
  group.add(terrain, halo);
  let signature = "";

  function apply(island: Island, health: Health): void {
    const next = `${island.kind}:${island.size.x}:${island.seed}`;
    if (signature !== "" && next !== signature) {
      terrain.geometry.dispose();
      terrain.geometry = buildTerrain(island);
    }
    signature = next;
    group.position.set(island.origin.x + island.size.x / 2, 0, island.origin.z + island.size.z / 2);
    halo.visible = health !== "good";
    if (health !== "good") halo.material = assets.haloMaterials[health];
    // The band's bright edge sits at 0.735 of the disc's radius: put that on the shore.
    halo.scale.setScalar(island.size.x / 0.735);
  }

  apply(initial, initialHealth);
  return {
    group,
    update: apply,
    dispose(): void {
      terrain.geometry.dispose();
      group.removeFromParent();
    },
  };
}
