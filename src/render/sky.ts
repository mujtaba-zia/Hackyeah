import * as THREE from "three";
import type { RenderAssets } from "./assets";
import { ModelBatch } from "./batch";
import { BILLBOARD_BASIS } from "./camera";
import { seededRange } from "./hash";
import { SKY_GRADIENT_GLSL, SUN_DIRECTION } from "./shading";

/** Drift speed range of a cloud, in world units per second. */
const DRIFT = [0.1, 0.34] as const;
/** How far beyond the world's edge clouds roam before wrapping round. */
const MARGIN = 30;

interface Cloud {
  x: number;
  y: number;
  z: number;
  width: number;
  speed: number;
}

/**
 * The sky as light. The backdrop is only a picture behind the world; this is
 * the same sky all the way round (blue overhead, pale at the horizon, warm
 * towards the sun, the haze's own blue from below), filtered into an
 * environment map that lights every surface from every direction and shows in
 * whatever is polished. It replaces a flat ambient light: what faces up is lit
 * blue, what faces the haze is lit from below, and brass reflects a horizon.
 */
export function createSkyLight(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(10, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { sunDirection: { value: SUN_DIRECTION } },
      vertexShader: /* glsl */ `
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 sunDirection;
        varying vec3 vDirection;
        void main() {
          vec3 direction = normalize( vDirection );
          vec3 above = mix( vec3( 0.92, 1.0, 1.1 ), vec3( 0.22, 0.42, 0.9 ), pow( max( direction.y, 0.0 ), 0.55 ) );
          vec3 below = mix( vec3( 0.55, 0.72, 0.9 ), vec3( 0.2, 0.34, 0.55 ), pow( max( - direction.y, 0.0 ), 0.6 ) );
          vec3 colour = mix( below, above, smoothstep( -0.08, 0.08, direction.y ) );
          // A broad warm glow round the sun; the sun itself is a light of its own.
          colour += vec3( 1.0, 0.82, 0.55 ) * 0.9 * pow( max( dot( direction, sunDirection ), 0.0 ), 6.0 );
          gl_FragColor = vec4( colour, 1.0 );
        }
      `,
    }),
  );
  const generator = new THREE.PMREMGenerator(renderer);
  const light = generator.fromScene(new THREE.Scene().add(dome));
  generator.dispose();
  dome.geometry.dispose();
  dome.material.dispose();
  return light;
}

const CLOUDS = { day: new THREE.Color(0xffffff), night: new THREE.Color(0x27304d) } as const;

/** The backdrop: a gradient fixed to the camera, stars in it at night, and clouds drifting below the islands. */
export class SkySystem {
  readonly clouds = new THREE.Group();
  private readonly skyGeometry = new THREE.PlaneGeometry(2, 2);
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly sky: THREE.Mesh;
  private readonly cloudMaterial: THREE.MeshBasicMaterial;
  /** One unit wide, half as tall, facing the camera; clouds scale it evenly. */
  private readonly cloudGeometry = new THREE.PlaneGeometry(1, 0.5).applyMatrix4(BILLBOARD_BASIS);
  private readonly batch: ModelBatch;
  private readonly matrix = new THREE.Matrix4();
  private drifting: Cloud[] = [];
  private worldWidth = -1;
  private worldDepth = -1;

  constructor(camera: THREE.OrthographicCamera, assets: RenderAssets) {
    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: { fogNear: assets.night, time: assets.time },
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vAspect;
        void main() {
          vUv = uv;
          // The backdrop is stretched over the view: how much wider than tall says how wide the view is.
          vAspect = length( modelMatrix[ 0 ].xyz ) / length( modelMatrix[ 1 ].xyz );
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float time;
        varying vec2 vUv;
        varying float vAspect;
        ${SKY_GRADIENT_GLSL}

        // The view is cut into squares, and about one in nine holds a star: somewhere in it, twinkling at its own pace.
        // Most are faint specks; a few are big and bright enough to glow.
        float stars( vec2 screen ) {
          vec2 square = screen * vec2( vAspect, 1.0 ) * 60.0;
          vec2 which = floor( square );
          vec4 chance = fract( sin( vec4( dot( which, vec2( 127.1, 311.7 ) ), dot( which, vec2( 269.5, 183.3 ) ), dot( which, vec2( 419.2, 371.9 ) ), dot( which, vec2( 12.9898, 78.233 ) ) ) ) * 43758.5453 );
          float size = chance.z * chance.z * chance.z;
          float star = 1.0 - smoothstep( 0.0, 0.05 + 0.09 * size, distance( fract( square ), 0.2 + 0.6 * chance.xy ) );
          float twinkle = 0.75 + 0.25 * sin( time * ( 1.0 + 3.0 * chance.x ) + chance.y * 6.2832 );
          return step( 0.89, chance.w ) * star * twinkle * ( 0.25 + 1.6 * size );
        }

        void main() {
          // They are fainter low down, where the air is deep, than up where it thins out.
          gl_FragColor = vec4( skyGradient( vUv ) + fogNear * stars( vUv ) * mix( 0.45, 1.0, vUv.y ) * vec3( 0.9, 1.0, 1.3 ), 1.0 );
        }
      `,
    });
    this.sky = new THREE.Mesh(this.skyGeometry, this.skyMaterial);
    this.cloudMaterial = new THREE.MeshBasicMaterial({
      map: assets.cloudTexture,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      // Clouds are the haze: they are not hidden by it.
      fog: false,
    });
    this.batch = new ModelBatch([{ geometry: this.cloudGeometry, material: this.cloudMaterial }], { animated: true, renderOrder: 1 });
    this.clouds.name = "clouds-below-islands";
    this.clouds.add(this.batch.group);
    this.sky.position.z = -3000;
    this.sky.renderOrder = -100;
    this.sky.frustumCulled = false;
    camera.add(this.sky);
  }

  /** Clouds are lit by nothing: by night they are painted dark. `amount` runs from 0 (day) to 1 (night). */
  setNight(amount: number): void {
    this.cloudMaterial.color.lerpColors(CLOUDS.day, CLOUDS.night, amount);
  }

  /** Stretches the backdrop over the whole view, given its extent in world units. */
  resize(viewWidth: number, viewHeight: number): void {
    this.sky.scale.set(viewWidth * 0.5, viewHeight * 0.5, 1);
  }

  setWorldSize(width: number, depth: number): void {
    if (width === this.worldWidth && depth === this.worldDepth) return;
    this.worldWidth = width;
    this.worldDepth = depth;
    const count = Math.round(THREE.MathUtils.clamp(((width + MARGIN * 2) * (depth + MARGIN * 2)) / 700, 14, 90));
    this.drifting = [];
    for (let index = 0; index < count; index += 1) {
      // Two decks: small clouds just under the islands, broad ones far below.
      const low = index % 3 === 0;
      this.drifting.push({
        x: seededRange(421, index * 5, -MARGIN, width + MARGIN),
        y: low ? seededRange(421, index * 5 + 1, -34, -20) : seededRange(421, index * 5 + 1, -11, -4.5),
        z: seededRange(421, index * 5 + 2, -MARGIN, depth + MARGIN),
        width: low ? seededRange(421, index * 5 + 3, 16, 30) : seededRange(421, index * 5 + 3, 5, 10),
        speed: seededRange(421, index * 5 + 4, DRIFT[0], DRIFT[1]),
      });
    }
    this.update(0);
  }

  update(delta: number): void {
    this.batch.begin();
    for (const cloud of this.drifting) {
      cloud.x += cloud.speed * delta;
      if (cloud.x > this.worldWidth + MARGIN) cloud.x = -MARGIN;
      this.matrix.makeScale(cloud.width, cloud.width, cloud.width).setPosition(cloud.x, cloud.y, cloud.z);
      this.batch.add("", this.matrix);
    }
    this.batch.end();
  }

  dispose(): void {
    this.sky.removeFromParent();
    this.clouds.removeFromParent();
    this.batch.dispose();
    this.skyGeometry.dispose();
    this.cloudGeometry.dispose();
    this.skyMaterial.dispose();
    this.cloudMaterial.dispose();
    this.drifting = [];
  }
}
