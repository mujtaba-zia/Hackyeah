import * as THREE from "three";
import { hashString, seededUnit } from "./hash";
import { HAZE_FRAGMENT_GLSL, HAZE_PARS_FRAGMENT_GLSL, HAZE_PARS_VERTEX_GLSL, HAZE_VERTEX_GLSL } from "./shading";
import { fallPoint, fallShape } from "./water";
import type { WaterfallEdge } from "./waterfalls";

/** What the particles need to know about the solid world behind them: its depth, and the size of that picture. */
export interface SceneDepth {
  texture: { value: THREE.Texture | null };
  resolution: { value: THREE.Vector2 };
  /** World units between the camera's near and far planes: depth is linear, so this turns it into distance. */
  span: { value: number };
}

// Three kinds of particle, told apart by a number each carries.
const MIST = 0;
const DROPLET = 1;
const VEIL = 2;
/** How many of each one waterfall has. */
const COUNT = { [MIST]: 14, [DROPLET]: 30, [VEIL]: 10 } as const;

/**
 * Mist, spray and the veil a waterfall ends in: every particle of every
 * waterfall in one draw. Nothing is simulated: a particle's place is worked
 * out in the vertex shader from the time and the random numbers it was given.
 *
 * They are soft particles. A flat puff that pokes into rock shows the line
 * where it is cut; each fragment therefore looks up how far behind it the
 * solid world is and fades out as that distance closes, so mist seems to hang
 * in front of the cliff and thin out into it.
 */
export class SprayLayer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private signature = "";

  constructor(time: { value: number }, night: { value: number }, depth: SceneDepth) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("uv", quad.getAttribute("uv"));
    geometry.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
      uniforms: { time, fogNear: night, sceneDepth: depth.texture, resolution: depth.resolution, depthSpan: depth.span },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 emitter;
        attribute vec3 lay;
        attribute vec4 chance;
        uniform float time;
        varying vec2 vUv;
        varying vec3 vPuff;
        ${HAZE_PARS_VERTEX_GLSL}
        void main() {
          vUv = uv;
          // A waterfall pours outward; "along" runs along its shore.
          vec2 outward = lay.xy;
          vec2 along = vec2( outward.y, - outward.x );
          float reach = lay.z;
          vec3 place = emitter.xyz;
          float size;
          if ( emitter.w < 0.5 ) {
            // Mist rises off the pool, widening and thinning.
            float age = fract( time * mix( 0.16, 0.3, chance.x ) + chance.y );
            place.xz += ( along * ( chance.z - 0.5 ) * reach * 1.5 + outward * ( chance.w - 0.35 ) * 1.5 ) * ( 0.35 + 0.65 * age );
            place.y += 0.1 + age * mix( 0.9, 2.1, chance.x );
            size = mix( 0.7, 2.3, age ) * ( 0.6 + 0.4 * chance.w ) * ( 0.6 + reach * 0.25 );
            vPuff = vec3( sin( age * 3.14159 ) * 0.46, 0.5, 0.0 );
          } else if ( emitter.w < 1.5 ) {
            // Spray: drops thrown up from where the fall lands, each on its own arc.
            float age = fract( time * mix( 0.7, 1.2, chance.x ) + chance.y );
            float aim = chance.z * 6.2832;
            float flight = age * 0.9;
            place.xz += ( along * cos( aim ) * reach * 0.5 + outward * sin( aim ) * 0.6 ) * mix( 0.6, 1.6, chance.w ) * flight + along * ( chance.y - 0.5 ) * reach * 0.6;
            place.y += 0.05 + mix( 1.6, 3.4, chance.w ) * flight - 4.9 * flight * flight;
            size = mix( 0.09, 0.2, chance.x );
            vPuff = vec3( ( 1.0 - age ) * 0.95, 0.12, 1.0 );
          } else {
            // The veil: where the second fall gives out it hangs as slow cloud, sinking and spreading.
            float age = fract( time * mix( 0.07, 0.13, chance.x ) + chance.y );
            place.xz += along * ( chance.z - 0.5 ) * reach * 2.0 + outward * ( chance.w - 0.5 ) * 2.0;
            place.y += 2.5 - age * 5.0 - chance.z * 2.0;
            size = mix( 2.2, 4.6, age ) * ( 0.5 + reach * 0.22 );
            vPuff = vec3( sin( age * 3.14159 ) * 0.28, 1.6, 0.0 );
          }
          // Laid out in view space, so the quad faces the camera whatever the camera's angle.
          vec4 mvPosition = viewMatrix * vec4( place, 1.0 );
          mvPosition.xy += position.xy * size;
          gl_Position = projectionMatrix * mvPosition;
          ${HAZE_VERTEX_GLSL}
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D sceneDepth;
        uniform vec2 resolution;
        uniform float depthSpan;
        varying vec2 vUv;
        // Opacity, the distance over which it softens into what is behind it, and whether it is a drop (1) or a puff (0).
        varying vec3 vPuff;
        ${HAZE_PARS_FRAGMENT_GLSL}
        void main() {
          float fromCentre = length( vUv - 0.5 ) * 2.0;
          float shape = mix( pow( 1.0 - smoothstep( 0.0, 1.0, fromCentre ), 1.6 ), 1.0 - smoothstep( 0.45, 1.0, fromCentre ), vPuff.z );
          float behind = ( texture2D( sceneDepth, gl_FragCoord.xy / resolution ).x - gl_FragCoord.z ) * depthSpan;
          gl_FragColor = vec4( moonlit( vec3( 0.9, 0.95, 1.0 ) ), vPuff.x * shape * clamp( behind / vPuff.y, 0.0, 1.0 ) );
          ${HAZE_FRAGMENT_GLSL}
        }
      `,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = "spray";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  /** Gives every waterfall its mist, spray and veil. */
  update(edges: readonly WaterfallEdge[]): void {
    const signature = edges.map((edge) => `${edge.id}:${edge.position.x}:${edge.position.z}:${edge.width}:${edge.depth}`).join(";");
    if (signature === this.signature) return;
    this.signature = signature;
    const each = COUNT[MIST] + COUNT[DROPLET] + COUNT[VEIL];
    const emitters = new Float32Array(edges.length * each * 4);
    const lays = new Float32Array(edges.length * each * 3);
    const chances = new Float32Array(edges.length * each * 4);
    const point = new THREE.Vector3();
    const outward = new THREE.Vector3();
    let particle = 0;
    for (const edge of edges) {
      const shape = fallShape(edge);
      const seed = hashString(edge.id);
      fallPoint(edge, 0, 0, 1, outward).sub(fallPoint(edge, 0, 0, 0, point));
      const sources = [
        [MIST, -shape.drop + 0.1, shape.landing],
        [DROPLET, -shape.drop + 0.05, shape.landing],
        [VEIL, -shape.drop - (shape.depth - shape.drop) * 0.72, shape.landing + shape.pool.out + 0.55],
      ] as const;
      for (const [kind, up, out] of sources) {
        fallPoint(edge, 0, up, out, point);
        for (let index = 0; index < COUNT[kind]; index += 1) {
          emitters.set([point.x, point.y, point.z, kind], particle * 4);
          lays.set([outward.x, outward.z, shape.width], particle * 3);
          for (let draw = 0; draw < 4; draw += 1) chances[particle * 4 + draw] = seededUnit(seed, particle * 4 + draw);
          particle += 1;
        }
      }
    }
    const geometry = this.mesh.geometry;
    // Frees the buffers of the particles being replaced; the quad's own are uploaded again on the next draw.
    geometry.dispose();
    geometry.setAttribute("emitter", new THREE.InstancedBufferAttribute(emitters, 4));
    geometry.setAttribute("lay", new THREE.InstancedBufferAttribute(lays, 3));
    geometry.setAttribute("chance", new THREE.InstancedBufferAttribute(chances, 4));
    geometry.instanceCount = particle;
    this.mesh.visible = particle > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}
