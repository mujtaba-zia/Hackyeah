import * as THREE from "three";

// Light and air shared by every material in the world. Three.js builds its
// shaders from named chunks; the world rewrites the ones for shadows, fog and
// tone mapping, once, so that every material (the kit's, the terrain's,
// sprites, lines) gets the same soft shadows, haze and film curve without
// being touched one by one.

/**
 * Everything solid is on this layer as well as the default one. It is what the
 * depth-and-normal pass draws, so it is what darkens corners, stops shafts of
 * light and softens the mist that drifts into it.
 */
export const SOLID_LAYER = 1;

/** Where the sun stands relative to what it lights: front-left, so shadows fall to the right. */
export const SUN_DIRECTION = new THREE.Vector3(-0.35, 1, 0.55).normalize();

/** World units of depth the sun's shadow map spans at every zoom; the soft-shadow filter turns depth back into distance with it. */
export const SHADOW_DEPTH_RANGE = 600;
/** How wide the sun looks from the ground (the tangent of half its angle): a shadow's edge blurs by this much per unit it falls. */
const SUN_SPREAD = 0.026;
/** Nothing casts a shadow from further above the ground it falls on than this. */
const TALLEST_CASTER = 12;
/** The widest a shadow's edge is filtered, in shadow-map texels: wider than this, the samples are too far apart to hide. */
const WIDEST_PENUMBRA = 26;

/**
 * Haze, by height: next to none on the grass, half hiding an island's rock
 * tip, complete a little below it. `ground` is how much of it a view ray has
 * passed through on reaching y = 0, and it thickens e-fold every `falloff`
 * units further down.
 */
export const HAZE = { ground: 0.014, falloff: 3.5 } as const;

/** A number as a GLSL float literal. */
export function float(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

/**
 * The backdrop by position on screen: deep air at the bottom, bright haze at
 * the top where the world recedes, a touch of light behind the middle. The
 * haze fades things towards the same colours, so they dissolve into the sky.
 * These are its colours in shadow; where the sun reaches the air, the light
 * pass brightens them.
 *
 * `fogNear` is how far into the night it is: 0 by day, 1 at night. Every
 * shader needs it, and three.js already hands every material the scene fog's
 * settings, so the world keeps it there (`scene.fog.near`) and nothing else
 * of that fog is used. A hand-written shader takes it as a uniform of the
 * same name (`RenderAssets.night`).
 */
export const SKY_GRADIENT_GLSL = /* glsl */ `
  uniform float fogNear;
  vec3 skyGradient(vec2 screen) {
    vec3 deep = mix(vec3(0.01, 0.037, 0.118), vec3(0.0016, 0.0034, 0.013), fogNear);
    vec3 middle = mix(vec3(0.049, 0.16, 0.38), vec3(0.0055, 0.012, 0.042), fogNear);
    vec3 high = mix(vec3(0.25, 0.47, 0.74), vec3(0.02, 0.036, 0.1), fogNear);
    vec3 colour = mix(mix(deep, middle, smoothstep(0.0, 0.55, screen.y)), high, smoothstep(0.42, 1.0, screen.y));
    return colour * (1.0 + 0.12 * (1.0 - smoothstep(0.0, 0.75, distance(screen, vec2(0.5, 0.62)))));
  }
`;

/** For what is drawn in its own colours and takes no light (water, mist): the same thing by moonlight, dim and blue. */
const MOONLIT_GLSL = /* glsl */ `
  vec3 moonlit(vec3 colour) {
    return colour * mix(vec3(1.0), vec3(0.13, 0.2, 0.36), fogNear);
  }
`;

/** How much of the haze lies between the camera and a point at a height. The camera's angle never changes, so height alone decides. */
const HAZE_AMOUNT_GLSL = /* glsl */ `
  float hazeAmount(float height) {
    return 1.0 - exp(-${float(HAZE.ground)} * exp(-height / ${float(HAZE.falloff)}));
  }
`;

/** For a vertex shader that has `mvPosition` and `gl_Position`: where the vertex is on screen, and how high in the world. */
export const HAZE_PARS_VERTEX_GLSL = "varying vec3 vHaze;";
export const HAZE_VERTEX_GLSL = /* glsl */ `
  // The view matrix only turns and moves the world, so its transpose undoes the turn.
  vHaze = vec3(gl_Position.xy / gl_Position.w * 0.5 + 0.5, dot(viewMatrix[1].xyz, mvPosition.xyz - viewMatrix[3].xyz));
`;
export const HAZE_PARS_FRAGMENT_GLSL = `varying vec3 vHaze;\n${SKY_GRADIENT_GLSL}\n${HAZE_AMOUNT_GLSL}\n${MOONLIT_GLSL}`;
export const HAZE_FRAGMENT_GLSL = "gl_FragColor.rgb = mix(gl_FragColor.rgb, skyGradient(vHaze.xy), hazeAmount(vHaze.z));";

/**
 * Which way, and how hard, the wind pushes at a place on the ground: a slow
 * swell crossing the world with quicker gusts riding on it. Mostly downwind,
 * never quite still.
 */
export const WIND_GLSL = /* glsl */ `
  uniform float windTime;
  vec2 windSway(vec2 ground) {
    float swell = sin(dot(ground, vec2(0.21, 0.13)) - windTime * 1.1);
    float gust = sin(dot(ground, vec2(0.83, -0.57)) - windTime * 2.7 + swell * 1.6);
    return vec2(0.8, 0.6) * (0.5 + 0.45 * swell + 0.3 * gust) + vec2(-0.6, 0.8) * 0.22 * sin(dot(ground, vec2(-0.4, 0.9)) - windTime * 1.9);
  }
`;

// Percentage-closer soft shadows for the sun. A first ring of samples finds how
// far above the surface whatever shades it is; the shadow's edge is then
// filtered over a width in proportion, so a shadow is crisp where it starts
// and blurs the further it falls. The sun's rays are parallel and its shadow
// map's depth is linear, which keeps the arithmetic to a multiplication:
// `shadowRadius` carries the map's texels per world unit (see `aimSun`).
const SOFT_SHADOW_GLSL = /* glsl */ `
		float softShadowTurn( vec2 pixel ) {
			return fract( 52.9829189 * fract( dot( pixel, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.283185307;
		}

		vec2 softShadowDisc( int index, int count, float turn ) {
			float angle = float( index ) * 2.399963229728653 + turn;
			return vec2( cos( angle ), sin( angle ) ) * sqrt( ( float( index ) + 0.5 ) / float( count ) );
		}

		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {

			shadowCoord.xyz /= shadowCoord.w;
			shadowCoord.z += shadowBias;

			// How the surface's own depth changes across the map, so that a wide filter on sloping ground does not shade the ground with itself.
			vec3 across = dFdx( shadowCoord.xyz );
			vec3 down = dFdy( shadowCoord.xyz );
			float area = across.x * down.y - across.y * down.x;
			vec2 slope = abs( area ) > 1e-12 ? vec2( down.y * across.z - across.y * down.z, across.x * down.z - down.x * across.z ) / area : vec2( 0.0 );

			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			if ( ! inFrustum || shadowCoord.z > 1.0 ) return 1.0;

			vec2 texel = 1.0 / shadowMapSize;
			float reach = min( ${float(SUN_SPREAD * TALLEST_CASTER)} * shadowRadius, ${float(WIDEST_PENUMBRA)} );
			slope = clamp( slope, - vec2( ${float(2 / SHADOW_DEPTH_RANGE)} ) / ( reach * texel ), vec2( ${float(2 / SHADOW_DEPTH_RANGE)} ) / ( reach * texel ) );
			float turn = softShadowTurn( gl_FragCoord.xy );

			float casters = 0.0;
			float casterDepth = 0.0;
			for ( int i = 0; i < 14; i ++ ) {
				vec2 offset = softShadowDisc( i, 14, turn ) * reach * texel;
				float depth = texture2D( shadowMap, shadowCoord.xy + offset ).r;
				if ( depth < shadowCoord.z + dot( offset, slope ) ) {
					casters += 1.0;
					casterDepth += depth;
				}
			}
			if ( casters == 0.0 ) return 1.0;

			float fall = max( 0.0, shadowCoord.z - casterDepth / casters ) * ${float(SHADOW_DEPTH_RANGE)};
			float blur = clamp( fall * ${float(SUN_SPREAD)} * shadowRadius, 1.0, reach );
			float lit = 0.0;
			for ( int i = 0; i < 20; i ++ ) {
				vec2 offset = softShadowDisc( i, 20, turn ) * blur * texel;
				lit += step( shadowCoord.z + dot( offset, slope ), texture2D( shadowMap, shadowCoord.xy + offset ).r );
			}

			return mix( 1.0, lit / 20.0, shadowIntensity );

		}
`;

// A film-like response: shadows sink a little, the middle keeps its contrast,
// and anything brighter than white rolls off into it instead of clipping. The
// curve is applied to a colour's brightest channel and the others follow, so
// a status colour keeps its hue wherever it is drawn; only what is far
// brighter than white (lamps, embers) bleaches towards it.
const FILM_CURVE_GLSL = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	float peak = max( color.r, max( color.g, color.b ) );
	float v = peak / 0.6;
	float mapped = saturate( ( v * ( v + 0.0245786 ) - 0.000090537 ) / ( v * ( 0.983729 * v + 0.4329510 ) + 0.238081 ) );
	color *= mapped / max( peak, 1e-5 );
	return mix( color, vec3( mapped ), 0.55 * smoothstep( 1.5, 9.0, peak ) );
}
`;

/** Replaces `find` in a chunk, and refuses to carry on if three.js no longer has it: a silent miss would quietly drop the effect. */
function rewrite(chunk: keyof typeof THREE.ShaderChunk, find: string | RegExp, replacement: string): void {
  const source = THREE.ShaderChunk[chunk];
  const next = source.replace(find, () => replacement);
  if (next === source) throw new Error(`world-shading: three.js shader chunk "${chunk}" has changed`);
  THREE.ShaderChunk[chunk] = next;
}

let installed = false;

/** Gives every material soft sun shadows, haze by height and the film curve. Idempotent; call before anything is drawn. */
export function installWorldShading(): void {
  if (installed) return;
  // The unfiltered lookup is the last of the three the chunk chooses between, after a bare "#else".
  // It stays, under another name; nothing calls it.
  rewrite("shadowmap_pars_fragment", /#else[^\n]*\n\s*float getShadow\( sampler2D/, `#else\n${SOFT_SHADOW_GLSL}\n\t\tfloat getShadowUnfiltered( sampler2D`);
  rewrite("tonemapping_pars_fragment", "vec3 CustomToneMapping( vec3 color ) { return color; }", FILM_CURVE_GLSL);
  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n${HAZE_PARS_VERTEX_GLSL}\n#endif`;
  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG\n${HAZE_VERTEX_GLSL}\n#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n${HAZE_PARS_FRAGMENT_GLSL}\n#endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG\n${HAZE_FRAGMENT_GLSL}\n#endif`;
  installed = true;
}

/**
 * For a material that takes no light (a line, a sprite) and is no light
 * itself: smoke, rain, rope. By night it dims like the lit things round it.
 */
export function dimByNight(material: THREE.Material): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <fog_fragment>", "gl_FragColor.rgb = moonlit( gl_FragColor.rgb );\n#include <fog_fragment>");
  };
}

/**
 * Makes a lit material's geometry lean and flutter in the wind: the higher a
 * vertex stands above its model's foot, the further it moves. `bend` is the
 * lean, in units, of a point one unit up in the strongest gust.
 */
export function swayInWind(material: THREE.Material, time: { value: number }, bend: number): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = time;
    shader.uniforms.windBend = { value: bend };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float windBend;\n${WIND_GLSL}`)
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 windFoot = ( modelMatrix * instanceMatrix[ 3 ] ).xyz;
          float windLift = max( transformed.y, 0.0 );
          vec2 windPush = windSway( windFoot.xz ) * windLift * windLift;
          // Leaves flutter on their own, a little, on top of the lean.
          windPush += 0.3 * windLift * vec2( sin( windTime * 5.3 + dot( position, vec3( 7.1, 3.3, 5.7 ) ) + windFoot.x ), cos( windTime * 4.1 + dot( position, vec3( 4.3, 6.1, 2.9 ) ) + windFoot.z ) );
          // The push is in the world's axes; an instance may be turned and scaled, so turn it back into the model's.
          transformed.xz += ( vec3( windPush.x, 0.0, windPush.y ) * mat3( instanceMatrix ) ).xz * windBend / dot( instanceMatrix[ 0 ].xyz, instanceMatrix[ 0 ].xyz );
        #endif`,
      );
  };
}
