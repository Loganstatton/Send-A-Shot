// Terrain material: blends five photographed ground surfaces (Poly Haven, CC0) by what the simulation says each
// patch of ground is (meadow, forest floor, sand, rock, soil), with bare rock on steep slopes.
// The renderer's vertex colours still carry season, frost, snow and water depth: the photographs add the detail,
// the colours keep the world's state. Until the textures arrive, the plain coloured terrain is drawn.
import * as THREE from "three";

export const GROUND_LAYERS = ["meadow", "forest", "sand", "rock", "soil"];

// mean colour of a texture (linear), so the photograph can be used as relative detail on top of the season colour
function meanColor(tex) {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 16; const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(tex.image, 0, 0, 16, 16); const d = x.getImageData(0, 0, 16, 16).data; const m = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k];
    return new THREE.Color().setRGB(m[0] / 256 / 255, m[1] / 256 / 255, m[2] / 256 / 255, THREE.SRGBColorSpace);
  } catch { return new THREE.Color(0.35, 0.33, 0.3); }
}

export function makeTerrainMaterial(assets, profile) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const U = {
    gTex: { value: [] }, gNor: { value: [] }, gMean: { value: GROUND_LAYERS.map(() => new THREE.Color(0.4, 0.4, 0.4)) },
    gScale: { value: [1 / 1.6, 1 / 1.6, 1 / 2.2, 1 / 4.5, 1 / 1.8] },  // world units one photograph covers: about 4 m of grass, 11 m of rock
    gWet: { value: 0 },   // 0 dry .. 1 soaked: rain darkens the ground and gives it a sheen
  };
  mat.setWet = v => { U.gWet.value = v; };
  mat.userData.ready = false;
  const apply = () => {
    mat.defines = { GROUND: 1, GROUND_NORMALS: profile.shadow > 0 ? 1 : 0, GROUND_ANTITILE: profile.post ? 1 : 0 };
    mat.needsUpdate = true;
  };
  mat.setProfile = p => { profile = p; if (mat.userData.ready) apply(); };
  Promise.all(GROUND_LAYERS.flatMap(l => [assets.texture(`ground.${l}.color_rough`, { aniso: profile.aniso }), assets.texture(`ground.${l}.normal`, { aniso: profile.aniso })]))
    .then(t => {
      U.gTex.value = GROUND_LAYERS.map((_, i) => t[i * 2]); U.gNor.value = GROUND_LAYERS.map((_, i) => t[i * 2 + 1]);
      U.gMean.value = U.gTex.value.map(meanColor);
      mat.userData.ready = true; apply();
    }).catch(() => {});  // a failed texture is listed in diagnostics; the coloured terrain stays

  mat.onBeforeCompile = sh => {
    if (!mat.userData.ready) return;
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 splat; attribute float splat2;\nvarying vec4 vSplat; varying float vSoil; varying vec3 vWPos; varying vec3 vWNor;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSplat = splat; vSoil = splat2; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNor = normalize(mat3(modelMatrix) * objectNormal);");
    const L = GROUND_LAYERS.length;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
uniform sampler2D gTex[${L}]; uniform sampler2D gNor[${L}]; uniform vec3 gMean[${L}]; uniform float gScale[${L}]; uniform float gWet;
varying vec4 vSplat; varying float vSoil; varying vec3 vWPos; varying vec3 vWNor;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y); }
vec4 gSample(sampler2D t, vec2 uv, float k) {
  vec4 a = texture2D(t, uv);
#if GROUND_ANTITILE
  vec4 b = texture2D(t, vec2(uv.y, -uv.x) * 0.37 + 0.31);   // a second, larger, rotated copy breaks up visible repetition
  a = mix(a, b, k);
#endif
  return a;
}
vec4 gC; vec3 gN; float gW[${L}];`)
      .replace("#include <map_fragment>", `#include <map_fragment>
{
  float steep = smoothstep(0.86, 0.62, vWNor.y);
  float k = smoothstep(0.35, 0.65, gNoise(vWPos.xz * 0.045));
  // steep ground is bare rock in rocky country and high up; low banks (lake and river edges) are bare earth instead
  float steepRock = steep * clamp(vSplat.w * 2.0 + smoothstep(3.0, 9.0, vWPos.y), 0.0, 1.0);
  gW[0] = vSplat.x * (1.0 - steep); gW[1] = vSplat.y * (1.0 - steep * 0.6); gW[2] = vSplat.z; gW[3] = max(vSplat.w, steepRock); gW[4] = max(vSoil, steep - steepRock);
  gC = vec4(0.0); vec3 mean = vec3(0.0); float tot = 0.0; vec4 s[${L}];
  ${GROUND_LAYERS.map((_, i) => `s[${i}] = gSample(gTex[${i}], vWPos.xz * gScale[${i}], k);`).join("\n  ")}
  // height-aware blending: brighter (raised) detail wins at the edges, so borders look like real ground, not a fade
  ${GROUND_LAYERS.map((_, i) => `gW[${i}] = gW[${i}] > 0.001 ? pow(gW[${i}], 2.0) * (0.35 + dot(s[${i}].rgb, vec3(0.6))) : 0.0; tot += gW[${i}];`).join("\n  ")}
  tot = max(tot, 1e-4);
  ${GROUND_LAYERS.map((_, i) => `gW[${i}] /= tot; gC += s[${i}] * gW[${i}]; mean += gMean[${i}] * gW[${i}];`).join("\n  ")}
  vec3 detail = pow(clamp(gC.rgb / max(mean, vec3(0.02)), 0.0, 2.4), vec3(0.72));  // photographic detail, softened so it never overrides the season colour
  diffuseColor.rgb *= detail;
  diffuseColor.rgb *= 1.0 - gWet * 0.38 * (1.0 - steep * 0.5);   // soaked soil and rock are darker
#if GROUND_NORMALS
  gN = vec3(0.0);
  ${GROUND_LAYERS.map((_, i) => `if (gW[${i}] > 0.01) gN += (gSample(gNor[${i}], vWPos.xz * gScale[${i}], k).xyz * 2.0 - 1.0) * gW[${i}];`).join("\n  ")}
#endif
}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(roughness * clamp(gC.a * 1.05, 0.45, 1.0), 0.32, gWet * 0.8);")
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
#if GROUND_NORMALS
{
  vec3 Nw = normalize(vWNor), Tw = normalize(cross(vec3(0.0, 0.0, 1.0), Nw)), Bw = cross(Nw, Tw);
  vec3 n = normalize(vec3(gN.xy * 0.9, max(gN.z, 0.2)));
  vec3 pw = normalize(Tw * n.x + Bw * n.y + Nw * n.z);
  normal = normalize((viewMatrix * vec4(pw, 0.0)).xyz);
}
#endif`);
  };
  mat.customProgramCacheKey = () => "ground" + (mat.userData.ready ? JSON.stringify(mat.defines) : "0");
  return mat;
}
