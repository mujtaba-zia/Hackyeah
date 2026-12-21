import * as THREE from "three";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { GodRaysPass } from "./godrays";
import { SOLID_LAYER } from "./shading";
import type { SceneDepth } from "./spray";

/** Corners darken within this many world units of whatever crowds them. */
const OCCLUSION_RADIUS = 0.85;
/** Below this many screen pixels per world unit that radius is a pixel or two, and the pass is skipped. */
const OCCLUSION_FROM = 7;
/**
 * Only what is brighter than white by `threshold` glows: lamps, beacons,
 * embers, never a sunlit wall or the sky. By night eyes are wide open: less
 * counts as bright, and it glows further.
 */
const BLOOM = {
  day: { strength: 0.2, radius: 0.35, threshold: 2.2 },
  night: { strength: 0.46, radius: 0.55, threshold: 1.5 },
} as const;

/**
 * Ambient occlusion at one sample per CSS pixel. It is soft by nature, so on
 * a high-density screen, where the canvas has several pixels to each of
 * those, that costs a fraction of the work and shows no difference.
 */
class OcclusionPass extends GTAOPass {
  pixelRatio = 1;

  override setSize(width: number, height: number): void {
    super.setSize(Math.max(1, Math.round(width / this.pixelRatio)), Math.max(1, Math.round(height / this.pixelRatio)));
  }
}

/**
 * How a frame is put together. First everything solid is drawn once into a
 * picture of depths and surface directions; the world itself is then drawn in
 * high dynamic range (so a lamp can be many times brighter than white), and
 * on top of that picture come, in order: ambient occlusion, shafts of light
 * through the air, and the glow round whatever is brighter than white. The
 * renderer ends by folding the range back onto the screen with the film curve.
 */
export class RenderPipeline {
  /** The solid world's depth, for whatever needs to know how far behind it things are. */
  readonly depth: SceneDepth;
  private readonly solids: THREE.WebGLRenderTarget;
  private readonly facing = new THREE.MeshNormalMaterial({ blending: THREE.NoBlending });
  private readonly occlusion: OcclusionPass;
  private readonly shafts: GodRaysPass;
  private readonly bloom: UnrealBloomPass;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.OrthographicCamera,
    sun: THREE.DirectionalLight,
    night: { value: number },
  ) {
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.solids = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthTexture,
    });
    this.depth = {
      texture: { value: depthTexture },
      resolution: { value: new THREE.Vector2(1, 1) },
      span: { value: camera.far - camera.near },
    };

    this.occlusion = new OcclusionPass(scene, camera);
    // The pass would draw its own depths and directions, of everything, mist and glows included: give it the solid world's.
    this.occlusion.setGBuffer(depthTexture, this.solids.texture);
    this.occlusion.updateGtaoMaterial({ radius: OCCLUSION_RADIUS, thickness: 1.4, distanceFallOff: 1, scale: 1.7, samples: 12 });
    this.occlusion.updatePdMaterial({ radius: 6, rings: 2, samples: 12 });
    this.occlusion.blendIntensity = 0.9;
    this.shafts = new GodRaysPass(camera, sun, this.depth, night);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.day.strength, BLOOM.day.radius, BLOOM.day.threshold);
    renderer.setEffects([this.occlusion, this.shafts, this.bloom]);
  }

  /** Call before the renderer itself is resized: the renderer sizes the effects, and this decides how they take it. */
  setPixelRatio(pixelRatio: number): void {
    this.occlusion.pixelRatio = pixelRatio;
  }

  /** The size of the canvas in its own pixels. */
  setSize(width: number, height: number): void {
    this.solids.setSize(width, height);
    this.depth.resolution.value.set(width, height);
  }

  /** Sets the glow for the time of day; `amount` runs from 0 (day) to 1 (night). */
  setNight(amount: number): void {
    this.bloom.strength = THREE.MathUtils.lerp(BLOOM.day.strength, BLOOM.night.strength, amount);
    this.bloom.radius = THREE.MathUtils.lerp(BLOOM.day.radius, BLOOM.night.radius, amount);
    this.bloom.threshold = THREE.MathUtils.lerp(BLOOM.day.threshold, BLOOM.night.threshold, amount);
  }

  /** Tells the passes how big a world unit is on screen. */
  setScale(pixelsPerUnit: number): void {
    this.occlusion.enabled = pixelsPerUnit >= OCCLUSION_FROM;
  }

  render(): void {
    const { renderer, scene, camera } = this;
    camera.layers.set(SOLID_LAYER);
    scene.overrideMaterial = this.facing;
    renderer.setRenderTarget(this.solids);
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    camera.layers.set(0);
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  dispose(): void {
    this.renderer.setEffects([]);
    this.occlusion.dispose();
    this.shafts.dispose();
    this.bloom.dispose();
    this.solids.depthTexture?.dispose();
    this.solids.dispose();
    this.facing.dispose();
  }
}
