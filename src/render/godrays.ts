import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { CAMERA_HEIGHT, CAMERA_OFFSET } from "../../shared/geometry";
import { HAZE, SKY_GRADIENT_GLSL, float } from "./shading";
import type { SceneDepth } from "./spray";

/** How much brighter haze is in the sun than in shadow: the sky's own colour, this much again. */
const HAZE_GLOW = 0.85;
/** Dust in the air over the islands: how much of the sun's (or the moon's) light a unit of it scatters towards the camera. Enough to show a shaft, too little to veil the view. */
const DUST = 0.00067;
/** Dust hangs between these heights: from the grass to above the tallest tower. */
const DUST_LAYER = [-0.5, 10] as const;
/** Above this nothing casts a shadow, so the air is simply lit. */
const CEILING = 14;
/** Haze is complete long before this depth; nothing below it is worth working out. */
const SEABED = -80;

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`;

/**
 * Volumetric light. The air is not empty: haze lies below the islands and a
 * little dust hangs over them, and both glow where the sun reaches them. For
 * every pixel this walks the line of sight, asks the sun's shadow map at each
 * step whether that bit of air is lit, and adds up the glow. The air in an
 * island's or a tower's shadow stays dark, so the shadow shows as a shaft
 * through the bright air around it.
 *
 * It works at half size, each pixel starting its walk at a different depth so
 * that few steps do; the result is blurred back up to full size without
 * crossing edges in depth.
 */
export class GodRaysPass extends Pass {
  private readonly air = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
  private readonly uniforms = {
    shadowMap: { value: null as THREE.Texture | null },
    shadowMatrix: { value: new THREE.Matrix4() },
    clipToWorld: { value: new THREE.Matrix4() },
    // From any point of the world, the way to the camera. It never turns.
    toCamera: { value: new THREE.Vector3(CAMERA_OFFSET, CAMERA_HEIGHT, CAMERA_OFFSET).normalize() },
    sunColour: { value: new THREE.Color() },
    tDiffuse: { value: null as THREE.Texture | null },
    air: { value: this.air.texture },
    airTexel: { value: new THREE.Vector2(1, 1) },
  };
  private readonly walk: THREE.ShaderMaterial;
  private readonly blend: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(
    private readonly camera: THREE.OrthographicCamera,
    private readonly sun: THREE.DirectionalLight,
    depth: SceneDepth,
    night: { value: number },
  ) {
    super();
    const { shadowMap, shadowMatrix, clipToWorld, toCamera, sunColour, tDiffuse, air, airTexel } = this.uniforms;
    this.walk = new THREE.ShaderMaterial({
      uniforms: { sceneDepth: depth.texture, shadowMap, shadowMatrix, clipToWorld, toCamera },
      depthTest: false,
      depthWrite: false,
      vertexShader: VERTEX_SHADER,
      fragmentShader: /* glsl */ `
        uniform sampler2D sceneDepth;
        uniform sampler2D shadowMap;
        uniform mat4 shadowMatrix;
        uniform mat4 clipToWorld;
        uniform vec3 toCamera;
        varying vec2 vUv;

        // 1 where the sun reaches a point of the air, 0 in shadow.
        float sunlit( vec3 point ) {
          vec4 place = shadowMatrix * vec4( point, 1.0 );
          if ( point.y > ${float(CEILING)} || place.x < 0.0 || place.x > 1.0 || place.y < 0.0 || place.y > 1.0 || place.z > 1.0 ) return 1.0;
          return step( place.z, texture2D( shadowMap, place.xy ).x );
        }

        void main() {
          float depth = texture2D( sceneDepth, vUv ).x;
          vec3 surface = ( clipToWorld * vec4( vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0 ) ).xyz;
          // Behind empty sky the line of sight runs on down; stop it where the haze has long been complete.
          surface += toCamera * max( 0.0, ${float(SEABED)} - surface.y ) / toCamera.y;
          float start = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );

          // Haze. All of it between the camera and the surface dims the surface by "veiled"; that
          // much light is there to be scattered, and each step stands for an equal share of it, so
          // the steps crowd where the haze is, not in the clear air above it.
          float veiled = 1.0 - exp( - ${float(HAZE.ground)} * exp( - surface.y / ${float(HAZE.falloff)} ) );
          float haze = 0.0;
          for ( int i = 0; i < 12; i ++ ) {
            float passed = - log( 1.0 - veiled * ( float( i ) + start ) / 12.0 );
            float height = - ${float(HAZE.falloff)} * log( max( passed, 1e-6 ) / ${float(HAZE.ground)} );
            haze += sunlit( surface + toCamera * ( height - surface.y ) / toCamera.y );
          }

          // Dust: even through its layer, so even steps.
          float low = max( surface.y, ${float(DUST_LAYER[0])} );
          float dust = 0.0;
          for ( int i = 0; i < 8; i ++ ) {
            float height = mix( low, ${float(DUST_LAYER[1])}, ( float( i ) + start ) / 8.0 );
            dust += sunlit( surface + toCamera * ( height - surface.y ) / toCamera.y );
          }
          float through = max( 0.0, ${float(DUST_LAYER[1])} - low ) / toCamera.y;

          // How much lit haze, and how much lit dust, the line of sight passes through; what colour each glows is the blend's business.
          gl_FragColor = vec4( veiled * haze / 12.0, through * dust / 8.0, 0.0, depth );
        }
      `,
    });
    this.blend = new THREE.ShaderMaterial({
      uniforms: { tDiffuse, air, airTexel, sunColour, fogNear: night, sceneDepth: depth.texture, depthSpan: depth.span },
      depthTest: false,
      depthWrite: false,
      vertexShader: VERTEX_SHADER,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D air;
        uniform sampler2D sceneDepth;
        uniform float depthSpan;
        uniform vec2 airTexel;
        uniform vec3 sunColour;
        varying vec2 vUv;
        ${SKY_GRADIENT_GLSL}
        void main() {
          float depth = texture2D( sceneDepth, vUv ).x;
          vec2 lit = vec2( 0.0 );
          float weight = 0.0;
          // The nine half-size pixels around this one: nearer ones count for more, and those at another depth (across an edge) for next to nothing.
          vec2 middle = ( floor( vUv / airTexel ) + 0.5 ) * airTexel;
          for ( int y = -1; y <= 1; y ++ ) {
            for ( int x = -1; x <= 1; x ++ ) {
              vec2 at = middle + vec2( float( x ), float( y ) ) * airTexel;
              vec4 tap = texture2D( air, at );
              vec2 apart = ( at - vUv ) / airTexel;
              float share = exp( - dot( apart, apart ) * 0.9 ) / ( 0.05 + abs( tap.a - depth ) * depthSpan );
              lit += tap.rg * share;
              weight += share;
            }
          }
          lit /= weight;
          // Lit haze is the sky's colour, brighter; lit dust is the sun's.
          vec4 scene = texture2D( tDiffuse, vUv );
          gl_FragColor = vec4( scene.rgb + skyGradient( vUv ) * ${float(HAZE_GLOW)} * lit.x + sunColour * ${float(DUST)} * lit.y, scene.a );
        }
      `,
    });
  }

  override setSize(width: number, height: number): void {
    const halfWidth = Math.max(1, Math.ceil(width / 2));
    const halfHeight = Math.max(1, Math.ceil(height / 2));
    this.air.setSize(halfWidth, halfHeight);
    this.uniforms.airTexel.value.set(1 / halfWidth, 1 / halfHeight);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const shadowMap = this.sun.shadow.map?.depthTexture ?? null;
    renderer.setRenderTarget(this.air);
    if (shadowMap) {
      this.uniforms.shadowMap.value = shadowMap;
      this.uniforms.shadowMatrix.value.copy(this.sun.shadow.matrix);
      this.uniforms.clipToWorld.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
      this.uniforms.sunColour.value.copy(this.sun.color).multiplyScalar(this.sun.intensity);
      this.quad.material = this.walk;
      this.quad.render(renderer);
    } else {
      // Until the sun has drawn its first shadow map there is nothing to ask: no glow.
      renderer.clear();
    }
    this.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(writeBuffer);
    this.quad.material = this.blend;
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.air.dispose();
    this.walk.dispose();
    this.blend.dispose();
    this.quad.dispose();
  }
}
