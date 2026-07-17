import type { SampleRecord } from "./dataset.ts";

/**
 * Augmentación a nivel de LANDMARK, antes de featurizar.
 *
 * Con 100-300 muestras por clase no es opcional: es la diferencia entre ~88% y
 * ~97% de accuracy. Se hace sobre los landmarks crudos (no sobre el vector de
 * features) para que las transformaciones sean geométricamente coherentes.
 *
 * Nada de mirror-augmentation: un Tigre espejado es otra pose — los sellos
 * tienen mano definida arriba.
 */

const IMG_NOISE = 0.005; // unidades normalizadas
const WORLD_NOISE = 0.003; // metros
const ROT_2D = (12 * Math.PI) / 180;
const ROT_3D = (8 * Math.PI) / 180;
const SCALE = 0.1;
const SHIFT = 0.05;

function gauss(rnd: () => number): number {
  let u = 0;
  while (u === 0) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}

/**
 * Rotación/escala/traslación global de la imagen, aplicada a AMBAS manos a la
 * vez alrededor del centroide conjunto: así el offset entre manos se transforma
 * coherentemente, que es justo lo que el bloque B debe seguir viendo.
 *
 * La rotación se hace en espacio cuadrado (x·aspect): rotar en coordenadas
 * normalizadas sería un cizallamiento, no una rotación.
 */
function augmentImage(imgL: number[], imgR: number[], aspect: number, rnd: () => number): [number[], number[]] {
  const theta = (rnd() * 2 - 1) * ROT_2D;
  const scale = 1 + (rnd() * 2 - 1) * SCALE;
  const dx = (rnd() * 2 - 1) * SHIFT;
  const dy = (rnd() * 2 - 1) * SHIFT;
  const c = Math.cos(theta);
  const s = Math.sin(theta);

  // Centroide conjunto en espacio cuadrado.
  let cx = 0;
  let cy = 0;
  for (const a of [imgL, imgR]) {
    for (let i = 0; i < 21; i++) {
      cx += a[i * 3] * aspect;
      cy += a[i * 3 + 1];
    }
  }
  cx /= 42;
  cy /= 42;

  const tf = (a: number[]): number[] => {
    const out = a.slice();
    for (let i = 0; i < 21; i++) {
      const x = a[i * 3] * aspect - cx;
      const y = a[i * 3 + 1] - cy;
      const rx = (x * c - y * s) * scale + cx;
      const ry = (x * s + y * c) * scale + cy;
      out[i * 3] = rx / aspect + dx + gauss(rnd) * IMG_NOISE;
      out[i * 3 + 1] = ry + dy + gauss(rnd) * IMG_NOISE;
      out[i * 3 + 2] = a[i * 3 + 2] + gauss(rnd) * IMG_NOISE;
    }
    return out;
  };
  return [tf(imgL), tf(imgR)];
}

/**
 * Rotación 3D de los world landmarks alrededor de un eje aleatorio (Rodrigues),
 * la MISMA para ambas manos (simula un cambio de pose/cámara), anclada en la
 * muñeca de cada mano para que el origen no se mueva.
 */
function augmentWorld(wrl: number[], axis: [number, number, number], angle: number, rnd: () => number): number[] {
  const [kx, ky, kz] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ox = wrl[0];
  const oy = wrl[1];
  const oz = wrl[2];
  const out = wrl.slice();
  for (let i = 0; i < 21; i++) {
    const x = wrl[i * 3] - ox;
    const y = wrl[i * 3 + 1] - oy;
    const z = wrl[i * 3 + 2] - oz;
    const dot = kx * x + ky * y + kz * z;
    // v·cosθ + (k×v)·sinθ + k(k·v)(1−cosθ)
    out[i * 3] = ox + x * c + (ky * z - kz * y) * s + kx * dot * (1 - c) + gauss(rnd) * WORLD_NOISE;
    out[i * 3 + 1] = oy + y * c + (kz * x - kx * z) * s + ky * dot * (1 - c) + gauss(rnd) * WORLD_NOISE;
    out[i * 3 + 2] = oz + z * c + (kx * y - ky * x) * s + kz * dot * (1 - c) + gauss(rnd) * WORLD_NOISE;
  }
  return out;
}

export function augmentRecord(r: SampleRecord, rnd: () => number): SampleRecord {
  const [imgL, imgR] = augmentImage(r.imgL, r.imgR, r.aspect, rnd);

  // Eje aleatorio unitario.
  let kx = gauss(rnd);
  let ky = gauss(rnd);
  let kz = gauss(rnd);
  const n = Math.hypot(kx, ky, kz) || 1;
  kx /= n;
  ky /= n;
  kz /= n;
  const angle = (rnd() * 2 - 1) * ROT_3D;

  return {
    ...r,
    imgL,
    imgR,
    wrlL: augmentWorld(r.wrlL, [kx, ky, kz], angle, rnd),
    wrlR: augmentWorld(r.wrlR, [kx, ky, kz], angle, rnd),
  };
}
