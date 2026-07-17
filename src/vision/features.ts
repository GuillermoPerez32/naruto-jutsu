import type { Hand, HandPair, Landmark } from "./landmarker.ts";

/**
 * Vector de features para clasificar un sello.
 *
 * Es híbrido a propósito, y ésta es LA decisión de todo el módulo: ninguno de los
 * dos espacios que da MediaPipe basta por sí solo.
 *
 * - `worldLandmarks` recentra CADA mano en su propio centro. Dos manos juntas y
 *   dos manos separadas 30 cm producen vectores idénticos, así que no puede
 *   codificar el enganche entre manos — que es justo lo que distingue Tigre de
 *   Carnero de Serpiente.
 * - `landmarks` (imagen) sí comparten marco en x,y, pero su z es relativo a la
 *   muñeca de cada mano, así que la profundidad entre manos no es recuperable.
 *
 * De ahí: forma de cada mano del espacio world (métrico, fiel a la articulación,
 * invariante a la distancia de cámara) y geometría entre manos del espacio imagen
 * (el único que la tiene).
 *
 *   A  forma por mano      worldLandmarks   120
 *   B  relacional          landmarks x,y     84
 *   C  orientación abs.    landmarks          4
 *   D  profundidad         landmarks          1
 *                                          -----
 *                                            209
 */
export const FEATURE_DIM = 209;

export const BLOCK_A_DIM = 120;
export const BLOCK_B_DIM = 84;
export const BLOCK_C_DIM = 4;
export const BLOCK_D_DIM = 1;

/** Puntos de la base de la palma. Mucho menos ruidosos que las yemas. */
const PALM_POINTS = [0, 5, 9, 13, 17] as const;

// --- vectores 3D ---

type Vec3 = [number, number, number];

const sub = (a: Landmark, b: Landmark): Vec3 => [a.x - b.x, a.y - b.y, a.z - b.z];

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

function normalize3(a: Vec3): Vec3 {
  const n = norm3(a);
  return n < 1e-9 ? [0, 0, 0] : [a[0] / n, a[1] / n, a[2] / n];
}

const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/**
 * Bloque A para una mano: 60 dims.
 *
 * Marco ortonormal anclado a la palma, así que es invariante a rotación 3D
 * completa, a traslación y a escala.
 *
 * @param sigma -1 para la mano izquierda, +1 para la derecha. NO es opcional:
 *   `cross(w5-w0, w17-w0)` apunta hacia fuera de la palma en la mano derecha y
 *   hacia el DORSO en la izquierda. Sin este flip los marcos de las dos manos
 *   salen especulares y el bloque A es incoherente entre ellas.
 */
function blockAHand(world: Landmark[], sigma: number, out: Float32Array, at: number): void {
  const o = world[0];
  const m: Landmark = {
    x: (world[5].x + world[17].x) / 2,
    y: (world[5].y + world[17].y) / 2,
    z: (world[5].z + world[17].z) / 2,
  };

  const a = sub(world[5], o);
  const b = sub(world[17], o);
  const u = normalize3(sub(m, o));
  const n0 = scale3(cross(a, b), sigma);
  const v = normalize3(cross(n0, u));
  const n = cross(u, v);

  // Escala: longitud de la palma. Se elige porque muñeca→MCP no articula, así que
  // no cambia al flexionar los dedos (a diferencia del radio al centroide, que se
  // encoge al cerrar el puño).
  const s = norm3(sub(m, o));
  const inv = s < 1e-9 ? 0 : 1 / s;

  // p_i = Rᵀ(w_i − o)/s. Se salta i=0: es idénticamente (0,0,0).
  for (let i = 1; i <= 20; i++) {
    const d = sub(world[i], o);
    out[at + (i - 1) * 3 + 0] = dot3(u, d) * inv;
    out[at + (i - 1) * 3 + 1] = dot3(v, d) * inv;
    out[at + (i - 1) * 3 + 2] = dot3(n, d) * inv;
  }
}

/** Punto 2D en unidades de píxel cuadrado. */
interface P2 {
  x: number;
  y: number;
}

/**
 * Corrige el aspect ratio. `x` e `y` vienen normalizadas por denominadores
 * DISTINTOS (W y H), así que en crudo son anisotrópicas y toda distancia o ángulo
 * calculado sobre ellas está mal.
 */
const toSquare = (p: Landmark, aspect: number): P2 => ({ x: p.x * aspect, y: p.y });

function palmCenter(q: P2[]): P2 {
  let x = 0;
  let y = 0;
  for (const i of PALM_POINTS) {
    x += q[i].x;
    y += q[i].y;
  }
  return { x: x / PALM_POINTS.length, y: y / PALM_POINTS.length };
}

function palmRadius(q: P2[], c: P2): number {
  let acc = 0;
  for (const i of PALM_POINTS) {
    acc += (q[i].x - c.x) ** 2 + (q[i].y - c.y) ** 2;
  }
  return Math.sqrt(acc / PALM_POINTS.length);
}

/**
 * Ángulo del eje palmar (muñeca→MCP medio) en convención y-ARRIBA, así que con los
 * dedos hacia arriba vale ≈ +π/2. Ojo: las coordenadas de imagen son y-abajo, con
 * lo que el ángulo del mismo eje en el espacio de los puntos es −θ.
 */
const palmAngle = (q: P2[]) => Math.atan2(-(q[9].y - q[0].y), q[9].x - q[0].x);

/**
 * Featuriza un par de manos ya canonicalizado en ranuras L/R.
 *
 * @param aspect videoWidth / videoHeight
 */
export function featurize(pair: HandPair, aspect: number, out?: Float32Array): Float32Array {
  const f = out ?? new Float32Array(FEATURE_DIM);

  // --- A: forma por mano, del espacio world (120) ---
  blockAHand(pair.L.world, -1, f, 0);
  blockAHand(pair.R.world, +1, f, 60);

  // --- B: relacional, del espacio imagen (84) ---
  const qL = pair.L.image.map((p) => toSquare(p, aspect));
  const qR = pair.R.image.map((p) => toSquare(p, aspect));

  const cL = palmCenter(qL);
  const cR = palmCenter(qR);
  const rL = palmRadius(qL, cL);
  const rR = palmRadius(qR, cR);

  // Origen y escala COMPARTIDOS: es lo que hace que sobreviva el offset entre manos.
  const C: P2 = { x: (cL.x + cR.x) / 2, y: (cL.y + cR.y) / 2 };
  const S = (rL + rR) / 2;
  const invS = S < 1e-9 ? 0 : 1 / S;

  const thL = palmAngle(qL);
  const thR = palmAngle(qR);

  // Media circular de los DOS ejes palmares, no `normalize(cR - cL)`: en
  // Tigre/Carnero/Caballo las manos están casi concéntricas, esa diferencia es un
  // vector casi nulo y su dirección es ruido puro, que se propagaría a las 84 dims.
  const sinSum = Math.sin(thL) + Math.sin(thR);
  const cosSum = Math.cos(thL) + Math.cos(thR);
  const R_bar = Math.hypot(cosSum, sinSum) / 2;
  const theta = R_bar < 0.3 ? thL : Math.atan2(sinSum, cosSum);

  // Rot(+θ), no Rot(−θ): θ está en convención y-arriba pero estos puntos son
  // y-abajo, donde el eje palmar tiene ángulo −θ. Cancelarlo pide girar +θ;
  // girar −θ DUPLICARÍA el ángulo en vez de anularlo, y B dejaría de ser
  // invariante a la rotación.
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  let at = BLOCK_A_DIM;
  for (const q of [qL, qR]) {
    for (let i = 0; i < 21; i++) {
      const dx = (q[i].x - C.x) * invS;
      const dy = (q[i].y - C.y) * invS;
      f[at++] = dx * ct - dy * st;
      f[at++] = dx * st + dy * ct;
    }
  }

  // --- C: orientación absoluta, SIN canonicalizar (4) ---
  // A es invariante a rotación 3D y B a rotación in-plane, así que sin C el vector
  // habría tirado toda la orientación absoluta. Los sellos se hacen erguidos frente
  // al torso y la orientación respecto a la gravedad sí discrimina.
  f[at++] = Math.cos(thL);
  f[at++] = Math.sin(thL);
  f[at++] = Math.cos(thR);
  f[at++] = Math.sin(thR);

  // --- D: proxy de profundidad entre manos (1) ---
  // Lo único recuperable sobre qué mano está más cerca: la más cercana se ve mayor.
  f[at++] = rR < 1e-9 || rL < 1e-9 ? 0 : clamp(Math.log(rL / rR), -0.7, 0.7);

  return f;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Media y desviación por dimensión, congeladas en el entrenamiento. */
export interface Normalizer {
  mu: Float32Array;
  sigma: Float32Array;
}

export function applyNormalizer(f: Float32Array, n: Normalizer, out?: Float32Array): Float32Array {
  const o = out ?? new Float32Array(FEATURE_DIM);
  for (let i = 0; i < FEATURE_DIM; i++) {
    o[i] = (f[i] - n.mu[i]) / Math.max(n.sigma[i], 1e-6);
  }
  return o;
}

export function fitNormalizer(samples: readonly Float32Array[]): Normalizer {
  const mu = new Float32Array(FEATURE_DIM);
  const sigma = new Float32Array(FEATURE_DIM);
  if (samples.length === 0) return { mu, sigma: sigma.fill(1) };

  for (const s of samples) {
    for (let i = 0; i < FEATURE_DIM; i++) mu[i] += s[i];
  }
  for (let i = 0; i < FEATURE_DIM; i++) mu[i] /= samples.length;

  for (const s of samples) {
    for (let i = 0; i < FEATURE_DIM; i++) sigma[i] += (s[i] - mu[i]) ** 2;
  }
  for (let i = 0; i < FEATURE_DIM; i++) sigma[i] = Math.sqrt(sigma[i] / samples.length);

  return { mu, sigma };
}

/** Reconstruye un par L/R desde landmarks crudos guardados en el dataset. */
export function pairFromRaw(
  imgL: number[], imgR: number[], wrlL: number[], wrlR: number[],
): HandPair {
  const toLm = (a: number[]): Landmark[] => {
    const out: Landmark[] = [];
    for (let i = 0; i < 21; i++) out.push({ x: a[i * 3], y: a[i * 3 + 1], z: a[i * 3 + 2] });
    return out;
  };
  const hand = (img: number[], wrl: number[]): Hand => ({ image: toLm(img), world: toLm(wrl) });
  return { L: hand(imgL, wrlL), R: hand(imgR, wrlR) };
}
