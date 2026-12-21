import * as THREE from "three";
import type { RenderAssets } from "./assets";
import { hashString } from "./hash";
import { boulders, ROCK } from "./islands";
import { HAZE_FRAGMENT_GLSL, HAZE_PARS_FRAGMENT_GLSL, HAZE_PARS_VERTEX_GLSL, HAZE_VERTEX_GLSL, SOLID_LAYER, SUN_DIRECTION } from "./shading";
import type { IslandEdge, WaterfallEdge } from "./waterfalls";

export interface WaterfallVisual {
  readonly group: THREE.Group;
  update(edge: WaterfallEdge): void;
  dispose(): void;
}

/** A waterfall is modelled pouring towards +z; this turns it to pour off each shore. */
const FACING: Record<IslandEdge, number> = { south: 0, east: Math.PI / 2, north: Math.PI, west: -Math.PI / 2 };

/**
 * The measurements of one waterfall in its own frame: the lip of the shore at
 * the origin, x along the shore, z out over the drop. The water wells up on
 * the grass, pours over the lip into a pool on a rock ledge, and spills from
 * the pool's far rim into the open air.
 */
export interface FallShape {
  width: number;
  /** How far below the lip the pool lies. */
  drop: number;
  /** How far out from the lip the first fall lands, which is the middle of the pool. */
  landing: number;
  /** The pool's half-widths, along the shore and outwards. */
  pool: { across: number; out: number };
  /** How far below the lip the second fall has thinned to nothing. */
  depth: number;
}

export function fallShape(edge: WaterfallEdge): FallShape {
  return {
    width: edge.width,
    drop: THREE.MathUtils.clamp(edge.depth * 0.2, 2.2, 3.4),
    landing: 0.7,
    pool: { across: edge.width * 0.5 + 0.35, out: 0.85 },
    depth: edge.depth,
  };
}

/** A point of a waterfall's own frame, in the world. */
export function fallPoint(edge: WaterfallEdge, across: number, up: number, out: number, target: THREE.Vector3): THREE.Vector3 {
  const turn = FACING[edge.side];
  return target.set(
    edge.position.x + across * Math.cos(turn) + out * Math.sin(turn),
    up,
    edge.position.z - across * Math.sin(turn) + out * Math.cos(turn),
  );
}

/** One cross-section of a stream: where it is, how wide, and how the water behaves there. */
interface Station {
  out: number;
  up: number;
  width: number;
  /** How fast the water runs, against a free fall's 1. */
  speed: number;
  /** How much of it is white. */
  foam: number;
  /** 0 where the stream is not there yet, or no longer. */
  body: number;
}

const RIBBON_SPAN = 6;

/**
 * A stream as a ribbon through its cross-sections. Its texture coordinates
 * are how far across it a point is (0 to 1) and how far along it in world
 * units, counted from `start`, so the pattern neither stretches nor jumps
 * where one ribbon hands over to the next.
 */
function ribbon(stations: readonly Station[], start: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const flows: number[] = [];
  const indices: number[] = [];
  let along = start;
  stations.forEach((station, row) => {
    const before = stations[row - 1];
    if (before) along += Math.hypot(station.out - before.out, station.up - before.up);
    for (let column = 0; column <= RIBBON_SPAN; column += 1) {
      const across = column / RIBBON_SPAN;
      positions.push((across - 0.5) * station.width, station.up, station.out);
      uvs.push(across, along);
      flows.push(station.speed, station.foam, station.body);
    }
    if (row === 0) return;
    const upper = (row - 1) * (RIBBON_SPAN + 1);
    const lower = row * (RIBBON_SPAN + 1);
    for (let column = 0; column < RIBBON_SPAN; column += 1) {
      indices.push(upper + column, lower + column, upper + column + 1, upper + column + 1, lower + column, lower + column + 1);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("flow", new THREE.Float32BufferAttribute(flows, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** The lawn's spring and the first fall: slow and clear on the grass, quickening and whitening as it drops into the pool. */
function upperFall(shape: FallShape): THREE.BufferGeometry {
  const { width, drop, landing } = shape;
  const stations: Station[] = [
    { out: -1.55, up: 0.07, width: width * 0.3, speed: 0.2, foam: 0, body: 0 },
    { out: -1.1, up: 0.07, width: width * 0.8, speed: 0.25, foam: 0, body: 1 },
    { out: -0.35, up: 0.07, width, speed: 0.4, foam: 0.05, body: 1 },
    { out: 0.03, up: 0.06, width, speed: 0.7, foam: 0.3, body: 1 },
  ];
  // Water leaves the lip level and falls ever faster: straight out at first, then a parabola.
  for (let step = 1; step <= 10; step += 1) {
    const fall = step / 10;
    stations.push({
      out: 0.03 + (landing - 0.03) * fall,
      up: 0.06 - (drop + 0.02) * fall * fall,
      width: width * (1 - 0.14 * fall),
      speed: 0.7 + 0.6 * fall,
      foam: 0.3 + 0.45 * fall,
      body: 1,
    });
  }
  return ribbon(stations, 0);
}

/** The second fall: over the pool's rim and down, spreading and thinning until it is spray. */
function lowerFall(shape: FallShape): THREE.BufferGeometry {
  const { width, drop, depth } = shape;
  const rim = shape.landing + shape.pool.out;
  const stations: Station[] = [
    { out: rim - 0.5, up: -drop + 0.05, width: width * 0.7, speed: 0.35, foam: 0.2, body: 0 },
    { out: rim - 0.05, up: -drop + 0.04, width: width * 0.82, speed: 0.6, foam: 0.35, body: 1 },
  ];
  for (let step = 1; step <= 14; step += 1) {
    const fall = step / 14;
    stations.push({
      out: rim - 0.05 + 0.85 * fall,
      up: -drop + 0.04 - (depth - drop) * fall * fall,
      width: width * (0.82 + 0.3 * fall),
      speed: 0.6 + 0.9 * fall,
      foam: 0.35 + 0.4 * fall,
      body: 1 - THREE.MathUtils.smoothstep(fall, 0.4, 1),
    });
  }
  return ribbon(stations, drop + 2.5);
}

/** The pool: churned white where the fall lands, calming as it drifts to the rim it spills over. */
function plungePool(shape: FallShape): THREE.BufferGeometry {
  const { drop, landing, pool } = shape;
  const rings = 5;
  const spokes = 20;
  const positions: number[] = [0, -drop + 0.03, landing];
  const uvs: number[] = [0.5, drop + 1.7];
  const flows: number[] = [0.3, 1, 1];
  const indices: number[] = [];
  for (let ring = 1; ring <= rings; ring += 1) {
    const share = ring / rings;
    for (let spoke = 0; spoke < spokes; spoke += 1) {
      const angle = (spoke / spokes) * Math.PI * 2;
      const across = Math.cos(angle) * pool.across * share;
      const out = Math.sin(angle) * pool.out * share;
      positions.push(across, -drop + 0.03, landing + out);
      uvs.push(across / (pool.across * 2) + 0.5, drop + 1.7 + out);
      // The edge fades into the rock, except towards the rim the water leaves by.
      const leaving = Math.max(0, Math.sin(angle));
      flows.push(0.22 + 0.25 * leaving * share, 1 - share * 0.8, share < 1 ? 1 : leaving ** 2);
      if (ring === 1) indices.push(0, 1 + ((spoke + 1) % spokes), 1 + spoke);
      else {
        const inner = 1 + (ring - 2) * spokes;
        const outer = 1 + (ring - 1) * spokes;
        const next = (spoke + 1) % spokes;
        indices.push(inner + spoke, inner + next, outer + next, inner + spoke, outer + next, outer + spoke);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("flow", new THREE.Float32BufferAttribute(flows, 3));
  geometry.setIndex(indices);
  return geometry;
}

const MOSS = new THREE.Color("#5d8f4a");

/**
 * The shelf of rock the pool sits on: a lump of the same boulders as the
 * cliff it grows out of, sliced flat on top and hollowed where the water lies.
 */
function ledge(seed: number, shape: FallShape): THREE.BufferGeometry {
  const { drop, landing, pool } = shape;
  const radius = { across: pool.across + 0.95, down: 1.55, out: 2.55 };
  const centre = { up: -drop - 0.95, out: landing - 1.1 };
  const floor = -drop - 0.02;
  const rings = 14;
  const spokes = 24;
  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const tone = new THREE.Color();
  for (let ring = 0; ring <= rings; ring += 1) {
    const polar = (ring / rings) * Math.PI;
    for (let spoke = 0; spoke < spokes; spoke += 1) {
      const angle = (spoke / spokes) * Math.PI * 2;
      const x = Math.sin(polar) * Math.cos(angle);
      const y = Math.cos(polar);
      const z = Math.sin(polar) * Math.sin(angle);
      const relief = boulders(seed, x * 1.5 + 7, y * 1.5, z * 1.5);
      const bulge = 1 + 0.3 * (relief - 0.5);
      const across = x * radius.across * bulge;
      const out = centre.out + z * radius.out * bulge;
      let up = centre.up + y * radius.down * bulge;
      const above = up - floor;
      if (above > 0) up = floor + above * 0.1;
      // The basin: a shallow dish under the pool.
      const inPool = (across / pool.across) ** 2 + ((out - landing) / pool.out) ** 2;
      if (above > 0 && inPool < 1) up = Math.min(up, floor - 0.1 * (1 - inPool));
      positions.push(across, up, out);
      tone.copy(ROCK[0]).lerp(ROCK[1], THREE.MathUtils.clamp(-y * 0.5 + 0.5, 0, 1)).multiplyScalar(0.6 + 0.4 * relief);
      if (above > 0) tone.lerp(MOSS, 0.75 * THREE.MathUtils.smoothstep(inPool, 1, 1.5));
      colours.push(tone.r, tone.g, tone.b);
    }
    if (ring === 0) continue;
    const upper = (ring - 1) * spokes;
    const lower = ring * spokes;
    for (let spoke = 0; spoke < spokes; spoke += 1) {
      const next = (spoke + 1) % spokes;
      indices.push(upper + spoke, upper + next, lower + next, upper + spoke, lower + next, lower + spoke);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Moving water. A small noise texture is carried along the current, which
 * runs down the ribbon and strays from it by the flow map; because the
 * current differs from place to place the texture would smear, so two copies
 * are carried for one short cycle each, half a cycle apart, and each is
 * swapped for a fresh one while the other covers for it.
 */
export function createWaterMaterial(
  time: { value: number },
  night: { value: number },
  flowMap: THREE.Texture,
  noise: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { time, fogNear: night, flowMap: { value: flowMap }, waterNoise: { value: noise }, sunDirection: { value: SUN_DIRECTION } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 flow;
      uniform vec3 sunDirection;
      varying vec2 vUv;
      varying vec3 vFlow;
      varying float vLight;
      ${HAZE_PARS_VERTEX_GLSL}
      void main() {
        vUv = uv;
        vFlow = flow;
        // A fall on the side of the island the sun does not reach is in the island's shade.
        vLight = 0.62 + 0.38 * smoothstep( -0.3, 0.5, dot( normalize( mat3( modelMatrix ) * vec3( 0.0, 0.35, 1.0 ) ), sunDirection ) );
        vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        ${HAZE_VERTEX_GLSL}
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      uniform sampler2D flowMap;
      uniform sampler2D waterNoise;
      varying vec2 vUv;
      varying vec3 vFlow;
      varying float vLight;
      ${HAZE_PARS_FRAGMENT_GLSL}
      void main() {
        vec2 stray = texture2D( flowMap, vUv * vec2( 0.4, 0.085 ) ).rg - 0.5;
        vec2 current = vec2( stray.x * 0.45, 0.55 + stray.y * 0.3 ) * vFlow.x;
        const float cycle = 1.6;
        float turn = time / cycle;
        float first = fract( turn );
        float second = fract( turn + 0.5 );
        vec2 place = vUv * vec2( 1.0, 0.16 );
        vec4 fresh = texture2D( waterNoise, place - current * first + vec2( 0.31, 0.57 ) * floor( turn ) );
        vec4 other = texture2D( waterNoise, place - current * second + vec2( 0.31, 0.57 ) * floor( turn + 0.5 ) + 0.5 );
        vec4 water = mix( fresh, other, abs( 1.0 - 2.0 * first ) );

        float foam = smoothstep( 0.75 - 0.5 * vFlow.y, 1.05 - 0.45 * vFlow.y, water.g * 0.62 + water.r * 0.5 );
        // Ragged at the sides and where the stream thins: the strands show there, not a straight edge.
        float side = smoothstep( 0.0, 0.16, vUv.x ) * smoothstep( 1.0, 0.84, vUv.x );
        float sheet = smoothstep( 0.3, 0.62, water.r * 0.75 + side * 0.7 - ( 1.0 - vFlow.z ) * 0.85 );
        float sparkle = smoothstep( 0.8, 1.0, water.b ) * foam;
        // Slow water lies deep: dark, and hiding what is under it. Falling water is a thin white sheet.
        float falling = smoothstep( 0.3, 0.8, vFlow.x );
        vec3 colour = mix( mix( vec3( 0.025, 0.17, 0.36 ), vec3( 0.05, 0.3, 0.6 ), falling ), vec3( 0.86, 0.95, 1.0 ), clamp( foam + water.r * ( 0.08 + 0.22 * falling ), 0.0, 1.0 ) ) * vLight + sparkle * 0.5;
        gl_FragColor = vec4( moonlit( colour ), ( mix( 0.86, 0.5, falling ) + 0.4 * foam + 0.12 * water.r ) * sheet * vFlow.z );
        ${HAZE_FRAGMENT_GLSL}
      }
    `,
  });
}

/** One waterfall: its spring, both falls, the pool between them and the ledge the pool sits on. */
export function createWaterfallVisual(initial: WaterfallEdge, assets: RenderAssets): WaterfallVisual {
  const group = new THREE.Group();
  group.name = `waterfall:${initial.id}`;
  const rock = new THREE.Mesh(new THREE.BufferGeometry(), assets.terrainMaterial);
  rock.castShadow = true;
  rock.receiveShadow = true;
  rock.layers.enable(SOLID_LAYER);
  // Each part of the stream, with what shapes it.
  const parts: [THREE.Mesh, (shape: FallShape, seed: number) => THREE.BufferGeometry][] = [[rock, (shape, seed) => ledge(seed, shape)]];
  for (const shaper of [upperFall, plungePool, lowerFall]) {
    const stream = new THREE.Mesh(new THREE.BufferGeometry(), assets.waterMaterial);
    stream.renderOrder = 4;
    parts.push([stream, shaper]);
  }
  group.add(...parts.map(([mesh]) => mesh));
  let signature = "";

  function apply(edge: WaterfallEdge): void {
    const next = `${edge.side}:${edge.position.x}:${edge.position.z}:${edge.width}:${edge.depth}`;
    if (next === signature) return;
    signature = next;
    group.position.set(edge.position.x, 0, edge.position.z);
    group.rotation.y = FACING[edge.side];
    const shape = fallShape(edge);
    for (const [mesh, shaper] of parts) {
      mesh.geometry.dispose();
      mesh.geometry = shaper(shape, hashString(edge.id));
    }
  }

  apply(initial);
  return {
    group,
    update: apply,
    dispose(): void {
      for (const [mesh] of parts) mesh.geometry.dispose();
      group.removeFromParent();
    },
  };
}
