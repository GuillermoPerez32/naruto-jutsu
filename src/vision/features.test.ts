import { test } from "node:test";
import assert from "node:assert/strict";
import {
  featurize, FEATURE_DIM, BLOCK_A_DIM, BLOCK_B_DIM, BLOCK_C_DIM,
  fitNormalizer, applyNormalizer,
} from "./features.ts";
import type { Hand, HandPair, Landmark } from "./landmarker.ts";

// --- utilidades ---

/**
 * Mano sintética con geometría plausible: muñeca en el origen, MCPs en abanico y
 * dedos extendidos. `chirality` +1 derecha, -1 izquierda (refleja en x, que es lo
 * que hace la anatomía real).
 */
function syntheticHand(chirality: number, seed = 1): Landmark[] {
  const lm: Landmark[] = [{ x: 0, y: 0, z: 0 }];
  const rnd = mulberry32(seed);
  // 5 dedos × 4 puntos; el pulgar (idx 1-4) sale más lateral.
  for (let finger = 0; finger < 5; finger++) {
    const spread = (finger - 2) * 0.022;
    for (let joint = 0; joint < 4; joint++) {
      const up = 0.03 + joint * 0.022;
      lm.push({
        x: chirality * (spread + (finger === 0 ? 0.03 : 0) + rnd() * 0.001),
        y: up + rnd() * 0.001,
        z: rnd() * 0.002,
      });
    }
  }
  return lm;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const shift = (lm: Landmark[], dx: number, dy: number, dz = 0): Landmark[] =>
  lm.map((p) => ({ x: p.x + dx, y: p.y + dy, z: p.z + dz }));

const scaleLm = (lm: Landmark[], k: number): Landmark[] =>
  lm.map((p) => ({ x: p.x * k, y: p.y * k, z: p.z * k }));

/** Rotación 3D alrededor del eje Z. */
function rotZ(lm: Landmark[], rad: number): Landmark[] {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return lm.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c, z: p.z }));
}

/** Rotación 3D alrededor del eje Y: saca el gesto del plano de la cámara. */
function rotY(lm: Landmark[], rad: number): Landmark[] {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return lm.map((p) => ({ x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c }));
}

const ASPECT = 16 / 9;

function makePair(opts: {
  imgShift?: [number, number];
  imgScale?: number;
  imgRot?: number;
  worldRotY?: number;
} = {}): HandPair {
  const { imgShift = [0, 0], imgScale = 1, imgRot = 0, worldRotY = 0 } = opts;

  const baseL = syntheticHand(-1, 7);
  const baseR = syntheticHand(+1, 13);

  // World: metros, centrado en su propia muñeca.
  const wL = worldRotY ? rotY(baseL, worldRotY) : baseL;
  const wR = worldRotY ? rotY(baseR, worldRotY) : baseR;

  /**
   * Coloca una mano en el frame. La izquierda va a mayor x (frame SIN espejar).
   *
   * La rotación se aplica en espacio CUADRADO (x·aspect) y se deshace después,
   * porque `featurize` corrige el aspect ratio: rotar en coordenadas normalizadas
   * sería un cizallamiento allí dentro, no una rotación, y B cambiaría con razón.
   */
  const place = (lm: Landmark[], cx: number, cy: number): Landmark[] => {
    const centred = shift(lm, cx - 0.5, cy - 0.5);
    const sq = centred.map((p) => ({ x: p.x * ASPECT, y: p.y, z: p.z }));
    const rot = imgRot ? rotZ(sq, imgRot) : sq;
    const scaled = scaleLm(rot, imgScale);
    return scaled.map((p) => ({
      x: p.x / ASPECT + 0.5 + imgShift[0],
      y: p.y + 0.5 + imgShift[1],
      z: p.z,
    }));
  };

  const hand = (image: Landmark[], world: Landmark[]): Hand => ({ image, world });
  return {
    L: hand(place(baseL, 0.58, 0.45), wL),
    R: hand(place(baseR, 0.42, 0.45), wR),
  };
}

const maxAbsDiff = (a: Float32Array, b: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

const A = [0, BLOCK_A_DIM] as const;
const B = [BLOCK_A_DIM, BLOCK_A_DIM + BLOCK_B_DIM] as const;
const C = [BLOCK_A_DIM + BLOCK_B_DIM, BLOCK_A_DIM + BLOCK_B_DIM + BLOCK_C_DIM] as const;

// --- tests ---

test("dimensionalidad", () => {
  assert.equal(featurize(makePair(), 16 / 9).length, FEATURE_DIM);
  assert.equal(BLOCK_A_DIM + BLOCK_B_DIM + BLOCK_C_DIM + 1, FEATURE_DIM);
});

test("no produce NaN ni infinitos", () => {
  const f = featurize(makePair(), 16 / 9);
  for (let i = 0; i < FEATURE_DIM; i++) {
    assert.ok(Number.isFinite(f[i]), `dim ${i} no es finita: ${f[i]}`);
  }
});

test("invariante a traslación en la imagen (bloques B y C)", () => {
  const base = featurize(makePair(), 16 / 9);
  const moved = featurize(makePair({ imgShift: [0.13, -0.08] }), 16 / 9);
  assert.ok(maxAbsDiff(base, moved, ...B) < 1e-4, "B debe ser invariante a traslación");
  assert.ok(maxAbsDiff(base, moved, ...C) < 1e-4, "C debe ser invariante a traslación");
});

test("invariante a escala en la imagen (bloques B y C)", () => {
  const base = featurize(makePair(), 16 / 9);
  const zoomed = featurize(makePair({ imgScale: 1.6 }), 16 / 9);
  assert.ok(maxAbsDiff(base, zoomed, ...B) < 1e-4, "B debe ser invariante a escala");
  assert.ok(maxAbsDiff(base, zoomed, ...C) < 1e-4, "C debe ser invariante a escala");
});

test("invariante a rotación in-plane: B no cambia pero C SÍ", () => {
  const base = featurize(makePair(), 16 / 9);
  const rot = featurize(makePair({ imgRot: 0.35 }), 16 / 9);

  assert.ok(maxAbsDiff(base, rot, ...B) < 1e-3, "B debe ser invariante a rotación in-plane");
  // C es justo el bloque que conserva la orientación absoluta: si no cambiara,
  // el vector habría tirado toda la orientación y sería sobre-invariante.
  assert.ok(maxAbsDiff(base, rot, ...C) > 0.1, "C DEBE cambiar al rotar");
});

test("el bloque A es invariante a rotación 3D completa", () => {
  const base = featurize(makePair(), 16 / 9);
  const rot = featurize(makePair({ worldRotY: 0.4 }), 16 / 9);
  assert.ok(maxAbsDiff(base, rot, ...A) < 1e-3, "A debe ser invariante a rotación 3D");
});

test("el bloque A es invariante a la distancia de cámara", () => {
  // El espacio world ya viene en metros y recentrado, así que escalar la imagen no
  // puede tocar A. Si A cambiase, estaría leyendo del espacio equivocado.
  const base = featurize(makePair(), 16 / 9);
  const far = featurize(makePair({ imgScale: 0.4 }), 16 / 9);
  assert.equal(maxAbsDiff(base, far, ...A), 0);
});

test("corrige el aspect ratio: distinto aspect da distinto B", () => {
  // x e y vienen normalizadas por denominadores distintos. Si no se corrigiera,
  // featurizar el mismo gesto en 16:9 y en 4:3 daría lo mismo, y sería un bug.
  const f169 = featurize(makePair(), 16 / 9);
  const f43 = featurize(makePair(), 4 / 3);
  assert.ok(maxAbsDiff(f169, f43, ...B) > 1e-3, "B debe depender del aspect ratio");
});

test("el flip de quiralidad deja coherente la normal de la palma", () => {
  // Dos manos que son reflejo exacto la una de la otra (la relación anatómica
  // real). Reflejar NO es una rotación, así que ningún marco ortonormal rígido
  // puede darles coordenadas idénticas: forzosamente un eje se invierte.
  //
  // Lo que compra σ es elegir CUÁL. Con σ correcto: u y n (la normal de la palma)
  // coinciden y v se invierte, así que la normal significa "hacia la palma" en
  // ambas manos. Sin σ el patrón sería el contrario — n se invertiría y la z
  // querría decir "hacia la palma" en una mano y "hacia el dorso" en la otra.
  // Por eso este test discrimina si σ está bien puesto.
  const mirror = syntheticHand(+1, 99);
  const left = mirror.map((p) => ({ ...p, x: -p.x }));
  const pair: HandPair = {
    L: { image: shift(left, 0.6, 0.45), world: left },
    R: { image: shift(mirror, 0.4, 0.45), world: mirror },
  };
  const f = featurize(pair, 16 / 9);
  const aL = f.slice(0, 60);
  const aR = f.slice(60, 120);

  let du = 0, sv = 0, dn = 0;
  for (let i = 0; i < 20; i++) {
    du = Math.max(du, Math.abs(aL[i * 3] - aR[i * 3]));         // u: coincide
    sv = Math.max(sv, Math.abs(aL[i * 3 + 1] + aR[i * 3 + 1])); // v: antisimétrico
    dn = Math.max(dn, Math.abs(aL[i * 3 + 2] - aR[i * 3 + 2])); // n: coincide
  }
  assert.ok(du < 1e-4, `u debe coincidir, difiere ${du}`);
  assert.ok(sv < 1e-4, `v debe ser antisimétrico, suma ${sv}`);
  assert.ok(dn < 1e-4, `la normal de la palma debe coincidir, difiere ${dn}`);
});

test("el bloque B conserva el offset entre manos", () => {
  // Es LA razón de existir del bloque B: worldLandmarks no puede distinguir estos
  // dos casos, porque recentra cada mano en su propio centro.
  const juntas = featurize(makePair(), 16 / 9);

  const baseL = syntheticHand(-1, 7);
  const baseR = syntheticHand(+1, 13);
  const separadas: HandPair = {
    L: { image: shift(baseL, 0.85, 0.45), world: baseL },
    R: { image: shift(baseR, 0.15, 0.45), world: baseR },
  };
  const f2 = featurize(separadas, 16 / 9);

  assert.ok(maxAbsDiff(juntas, f2, ...B) > 0.1, "B debe distinguir manos juntas de separadas");
  assert.ok(maxAbsDiff(juntas, f2, ...A) < 1e-6, "y A no puede: recentra cada mano");
});

test("el proxy de profundidad detecta qué mano está más cerca", () => {
  const D = FEATURE_DIM - 1;
  const baseL = syntheticHand(-1, 7);
  const baseR = syntheticHand(+1, 13);

  const iguales: HandPair = {
    L: { image: shift(baseL, 0.6, 0.45), world: baseL },
    R: { image: shift(baseR, 0.4, 0.45), world: baseR },
  };
  // La izquierda más grande en imagen = más cerca de la cámara.
  const izqCerca: HandPair = {
    L: { image: shift(scaleLm(baseL, 1.5), 0.6, 0.45), world: baseL },
    R: { image: shift(baseR, 0.4, 0.45), world: baseR },
  };

  assert.ok(Math.abs(featurize(iguales, 16 / 9)[D]) < 0.05, "manos iguales ⇒ ~0");
  assert.ok(featurize(izqCerca, 16 / 9)[D] > 0.1, "izquierda más cerca ⇒ positivo");
});

test("el proxy de profundidad está acotado", () => {
  const D = FEATURE_DIM - 1;
  const baseL = syntheticHand(-1, 7);
  const baseR = syntheticHand(+1, 13);
  const extremo: HandPair = {
    L: { image: shift(scaleLm(baseL, 40), 0.6, 0.45), world: baseL },
    R: { image: shift(baseR, 0.4, 0.45), world: baseR },
  };
  // Float32: 0.7 no es representable exacto, así que se compara con tolerancia.
  assert.ok(Math.abs(featurize(extremo, 16 / 9)[D] - 0.7) < 1e-6);
});

test("gestos distintos dan vectores distintos", () => {
  const puño: HandPair = {
    L: { image: shift(scaleLm(syntheticHand(-1, 7), 0.3), 0.6, 0.45), world: scaleLm(syntheticHand(-1, 7), 0.3) },
    R: { image: shift(syntheticHand(+1, 13), 0.4, 0.45), world: syntheticHand(+1, 13) },
  };
  const f1 = featurize(makePair(), 16 / 9);
  const f2 = featurize(puño, 16 / 9);
  assert.ok(maxAbsDiff(f1, f2, 0, FEATURE_DIM) > 0.01);
});

test("normalizador: z-score deja media ~0 y desviación ~1", () => {
  const samples = [1, 2, 3, 4, 5, 6, 7, 8].map((s) =>
    featurize(makePair({ imgShift: [s * 0.01, 0], imgScale: 1 + s * 0.02, worldRotY: s * 0.05 }), 16 / 9),
  );
  const n = fitNormalizer(samples);
  const z = samples.map((s) => applyNormalizer(s, n));

  for (let i = 0; i < FEATURE_DIM; i++) {
    if (n.sigma[i] < 1e-5) continue; // dims constantes: z-score las deja en 0
    const mean = z.reduce((a, v) => a + v[i], 0) / z.length;
    const sd = Math.sqrt(z.reduce((a, v) => a + (v[i] - mean) ** 2, 0) / z.length);
    assert.ok(Math.abs(mean) < 1e-3, `dim ${i}: media ${mean}`);
    assert.ok(Math.abs(sd - 1) < 1e-2, `dim ${i}: desviación ${sd}`);
  }
});

test("normalizador sin muestras no divide por cero", () => {
  const n = fitNormalizer([]);
  const f = featurize(makePair(), 16 / 9);
  const z = applyNormalizer(f, n);
  for (let i = 0; i < FEATURE_DIM; i++) assert.ok(Number.isFinite(z[i]));
});
