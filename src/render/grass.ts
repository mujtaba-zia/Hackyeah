import * as THREE from "three";
import type { Island } from "../../shared/types";
import type { Footpath } from "./districts";
import { seededRange, seededUnit } from "./hash";
import { shoreShare } from "./islands";
import { WIND_GLSL } from "./shading";
import { GROUND_LIFT } from "./towers";

/** Ground the grass keeps off: round patches (buildings, the plaza, boulders, a spring) and footpaths. */
export interface GrassClearings {
  discs: readonly { x: number; z: number; radius: number }[];
  paths: readonly Footpath[];
}

/** Every tuft on an island: where it stands, which way it is turned and how big it is (four numbers each), and its shade. */
export interface GrassPatch {
  tufts: Float32Array;
  shades: Float32Array;
}

/** Tufts per square unit of open ground. */
const DENSITY = 13;
const TUFT_SIZE = [0.7, 1.4] as const;
/** Grass stops this far short of the shore, so no blade hangs over the edge. */
const SHORE_MARGIN = 0.12;
/** Blades stand clear of a footpath's edge by this much. */
const PATH_MARGIN = 0.1;
/** Screen pixels per world unit between which grass grows in: further out than the first, blades are too small to draw. */
const GROWS_IN = [13, 24] as const;

function nearPath(x: number, z: number, { from, to, width }: Footpath): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const along = THREE.MathUtils.clamp(((x - from.x) * dx + (z - from.z) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(x - from.x - dx * along, z - from.z - dz * along) < width / 2 + PATH_MARGIN;
}

/**
 * A deterministic lawn for one island: one tuft in every cell of a fine grid,
 * nudged off its centre, wherever the ground is open.
 */
export function placeGrass(island: Island, clearings: GrassClearings): GrassPatch {
  const half = island.size.x / 2;
  const centreX = island.origin.x + half;
  const centreZ = island.origin.z + island.size.z / 2;
  const pitch = 1 / Math.sqrt(DENSITY);
  const cells = Math.ceil(island.size.x / pitch);
  const tufts: number[] = [];
  const shades: number[] = [];
  // Outskirts grass is the same grass, greyer: its shade starts at 1 instead of 0.
  const dull = island.kind === "outskirts" ? 1 : 0;
  const patchiness = seededRange(island.seed, 5, 0, Math.PI * 2);
  for (let row = 0; row < cells; row += 1) {
    for (let column = 0; column < cells; column += 1) {
      const salt = (row * cells + column) * 5 + 1000;
      const x = island.origin.x + (column + seededUnit(island.seed, salt)) * pitch;
      const z = island.origin.z + (row + seededUnit(island.seed, salt + 1)) * pitch;
      const fromCentre = Math.hypot(x - centreX, z - centreZ);
      if (fromCentre > half * shoreShare(island.seed, Math.atan2(z - centreZ, x - centreX)) - SHORE_MARGIN) continue;
      if (clearings.discs.some((disc) => (x - disc.x) ** 2 + (z - disc.z) ** 2 < disc.radius ** 2)) continue;
      if (clearings.paths.some((path) => nearPath(x, z, path))) continue;
      tufts.push(
        x,
        z,
        seededRange(island.seed, salt + 2, 0, Math.PI * 2),
        seededRange(island.seed, salt + 3, TUFT_SIZE[0], TUFT_SIZE[1]),
      );
      // Broad sunny and shady patches, with every tuft a little different from its neighbours.
      const patch = 0.5 + 0.5 * Math.sin(x * 0.55 + patchiness) * Math.sin(z * 0.47 - patchiness);
      shades.push(dull + Math.min(0.999, patch * 0.65 + seededUnit(island.seed, salt + 4) * 0.35));
    }
  }
  return { tufts: new Float32Array(tufts), shades: new Float32Array(shades) };
}

/**
 * One tuft: a few tapering blades leaning out from a point, each a strip of
 * three triangles. Every normal points straight up, so a blade is lit like
 * the ground it stands on whichever way it faces.
 */
function createTuftGeometry(): THREE.BufferGeometry {
  const blades = 4;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let blade = 0; blade < blades; blade += 1) {
    const turn = (blade / blades) * Math.PI + seededRange(977, blade * 4, -0.35, 0.35);
    const height = seededRange(977, blade * 4 + 1, 0.24, 0.4);
    const width = seededRange(977, blade * 4 + 2, 0.09, 0.13);
    const lean = seededRange(977, blade * 4 + 3, -0.14, 0.14);
    const out = 0.07 * (blade % 2 === 0 ? 1 : -1);
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const first = positions.length / 3;
    // Across the blade runs along (cos, sin); it leans, more with height, along the normal to that.
    for (const [side, rise] of [[-0.5, 0], [0.5, 0], [-0.32, 0.55], [0.32, 0.55], [0, 1]] as const) {
      const across = side * width;
      const forward = out + lean * rise * rise;
      positions.push(across * cos - forward * sin, rise * height, across * sin + forward * cos);
      normals.push(0, 1, 0);
      uvs.push(side + 0.5, rise);
    }
    indices.push(first, first + 1, first + 2, first + 1, first + 3, first + 2, first + 2, first + 3, first + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** Blades darker at the root, bending with the wind from the root up, and lit the same on both faces. */
function createGrassMaterial(windTime: { value: number }, growth: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = windTime;
    shader.uniforms.grassGrowth = growth;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        attribute vec4 tuft;
        attribute float shade;
        uniform float grassGrowth;
        varying vec2 vBlade;
        ${WIND_GLSL}`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
        float tuftSin = sin( tuft.z );
        float tuftCos = cos( tuft.z );
        vec3 transformed = vec3( position.x * tuftCos - position.z * tuftSin, position.y * grassGrowth, position.x * tuftSin + position.z * tuftCos ) * tuft.w;
        float bladeLift = uv.y * uv.y * grassGrowth;
        vec2 bladePush = windSway( tuft.xy ) * 0.17 * tuft.w + 0.025 * vec2( sin( windTime * 6.1 + tuft.x * 9.0 + tuft.y * 4.0 ), cos( windTime * 5.3 + tuft.y * 8.0 - tuft.x * 3.0 ) );
        transformed.xz += bladePush * bladeLift;
        // A bent blade is no longer: what it gains sideways it loses in height.
        transformed.y -= dot( bladePush, bladePush ) * bladeLift;
        transformed += vec3( tuft.x, ${GROUND_LIFT}, tuft.y );
        vBlade = vec2( shade, uv.y );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vBlade;")
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        vec3 bladeColour = mix( vec3( 0.07, 0.29, 0.055 ), vec3( 0.23, 0.6, 0.13 ), vBlade.y );
        bladeColour = mix( bladeColour, bladeColour * vec3( 1.28, 1.1, 0.62 ), fract( vBlade.x ) * 0.7 );
        // Outskirts grass has gone a little grey.
        bladeColour = mix( bladeColour, vec3( dot( bladeColour, vec3( 0.25, 0.6, 0.15 ) ) ) * vec3( 0.95, 1.0, 0.9 ), 0.45 * step( 1.0, vBlade.x ) );
        diffuseColor.rgb *= bladeColour;`,
      )
      // The stock chunk would turn the normal round on a blade's back face.
      .replace("#include <normal_fragment_begin>", "float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;");
  };
  return material;
}

/**
 * The lawn on every island: one draw per island, of one tuft repeated. Shown
 * only from close enough to tell blades apart; from further out the islands'
 * own green stands in for it.
 */
export class GrassLayer {
  readonly group = new THREE.Group();
  private readonly tuft = createTuftGeometry();
  private readonly growth = { value: 0 };
  private readonly material: THREE.MeshStandardMaterial;
  private readonly lawns = new Map<string, THREE.Mesh<THREE.InstancedBufferGeometry>>();

  constructor(windTime: { value: number }) {
    this.material = createGrassMaterial(windTime, this.growth);
    this.group.visible = false;
  }

  /** Lays an island's lawn afresh. */
  plant(island: Island, clearings: GrassClearings): void {
    this.remove(island.id);
    const patch = placeGrass(island, clearings);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = this.tuft.index;
    for (const name of ["position", "normal", "uv"]) geometry.setAttribute(name, this.tuft.getAttribute(name));
    geometry.setAttribute("tuft", new THREE.InstancedBufferAttribute(patch.tufts, 4));
    geometry.setAttribute("shade", new THREE.InstancedBufferAttribute(patch.shades, 1));
    geometry.instanceCount = patch.shades.length;
    // Tufts are placed in the vertex shader, so the geometry cannot measure itself.
    const half = island.size.x / 2;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(island.origin.x + half, 0, island.origin.z + island.size.z / 2), half + 1);
    const lawn = new THREE.Mesh(geometry, this.material);
    lawn.receiveShadow = true;
    this.lawns.set(island.id, lawn);
    this.group.add(lawn);
  }

  remove(islandId: string): void {
    const lawn = this.lawns.get(islandId);
    if (!lawn) return;
    lawn.geometry.dispose();
    lawn.removeFromParent();
    this.lawns.delete(islandId);
  }

  /** Grows the grass in or out for the current zoom. */
  setScale(pixelsPerUnit: number): void {
    this.growth.value = THREE.MathUtils.smoothstep(pixelsPerUnit, GROWS_IN[0], GROWS_IN[1]);
    this.group.visible = this.growth.value > 0;
  }

  dispose(): void {
    for (const id of [...this.lawns.keys()]) this.remove(id);
    this.tuft.dispose();
    this.material.dispose();
    this.group.removeFromParent();
  }
}
