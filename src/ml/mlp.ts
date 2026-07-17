import type { ClassId } from "../catalog/seals.ts";

/**
 * MLP 209 → 48 (ReLU) → 13 (softmax) escrito a mano.
 *
 * Sin TensorFlow.js a propósito: son ~120 líneas de matemática y meter TF.js
 * costaría megabytes de bundle — el mayor ahorro disponible tras MediaPipe.
 * 10.717 parámetros ⇒ ~40 µs por frame; el forward es ruido comparado con la
 * inferencia de MediaPipe (~1000× más cara).
 */

/**
 * Serialización de pesos: float32 en base64. ~4× más compacto que arrays de
 * números JSON y el round-trip es exacto bit a bit (con JSON, 0.1+0.2 no lo es).
 */
export function f32ToB64(a: Float32Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function b64ToF32(s: string): Float32Array {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export interface ModelJSON {
  version: 1;
  featureDim: number;
  /** Orden fijo de clases. Debe coincidir con CLASSES o el modelo se descarta. */
  classes: readonly ClassId[];
  arch: { hidden: number };
  norm: { mu: string; sigma: string };
  W1: string;
  b1: string;
  W2: string;
  b2: string;
  meta: {
    trainedAt: string;
    samples: number;
    valAccuracy: number;
    perClassF1: Partial<Record<ClassId, number>>;
  };
}

/** Gaussiana por Box-Muller sobre un RNG uniforme [0,1). */
export function gauss(rnd: () => number): number {
  let u = 0;
  while (u === 0) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}

export class Mlp {
  /** [hidden × inDim], fila por neurona oculta. */
  W1: Float32Array;
  b1: Float32Array;
  /** [outDim × hidden], fila por clase. */
  W2: Float32Array;
  b2: Float32Array;
  readonly inDim: number;
  readonly hidden: number;
  readonly outDim: number;

  // Campos explícitos, no parameter properties: Node los rechaza en strip-only.
  constructor(inDim: number, hidden: number, outDim: number, rnd?: () => number) {
    this.inDim = inDim;
    this.hidden = hidden;
    this.outDim = outDim;
    this.W1 = new Float32Array(hidden * inDim);
    this.b1 = new Float32Array(hidden);
    this.W2 = new Float32Array(outDim * hidden);
    this.b2 = new Float32Array(outDim);
    if (rnd) {
      // Inicialización He: adecuada para ReLU.
      const s1 = Math.sqrt(2 / inDim);
      const s2 = Math.sqrt(2 / hidden);
      for (let i = 0; i < this.W1.length; i++) this.W1[i] = gauss(rnd) * s1;
      for (let i = 0; i < this.W2.length; i++) this.W2[i] = gauss(rnd) * s2;
    }
  }

  paramCount(): number {
    return this.W1.length + this.b1.length + this.W2.length + this.b2.length;
  }

  /**
   * Forward de inferencia. Cero allocs si se pasan los buffers.
   * `hid` sale con las activaciones ReLU; `out` con el softmax.
   */
  probs(x: Float32Array, out: Float32Array, hid: Float32Array): Float32Array {
    const { inDim, hidden, outDim, W1, b1, W2, b2 } = this;
    for (let j = 0; j < hidden; j++) {
      let acc = b1[j];
      const row = j * inDim;
      for (let i = 0; i < inDim; i++) acc += W1[row + i] * x[i];
      hid[j] = acc > 0 ? acc : 0;
    }
    for (let o = 0; o < outDim; o++) {
      let acc = b2[o];
      const row = o * hidden;
      for (let j = 0; j < hidden; j++) acc += W2[row + j] * hid[j];
      out[o] = acc;
    }
    softmaxInPlace(out);
    return out;
  }

  /** Copia profunda de los pesos (para conservar el mejor modelo del training). */
  snapshot(): { W1: Float32Array; b1: Float32Array; W2: Float32Array; b2: Float32Array } {
    return {
      W1: this.W1.slice(),
      b1: this.b1.slice(),
      W2: this.W2.slice(),
      b2: this.b2.slice(),
    };
  }

  restore(s: { W1: Float32Array; b1: Float32Array; W2: Float32Array; b2: Float32Array }): void {
    this.W1.set(s.W1);
    this.b1.set(s.b1);
    this.W2.set(s.W2);
    this.b2.set(s.b2);
  }
}

export function softmaxInPlace(z: Float32Array): void {
  let max = -Infinity;
  for (let i = 0; i < z.length; i++) if (z[i] > max) max = z[i];
  let sum = 0;
  for (let i = 0; i < z.length; i++) {
    z[i] = Math.exp(z[i] - max);
    sum += z[i];
  }
  for (let i = 0; i < z.length; i++) z[i] /= sum;
}

export function modelToJSON(
  mlp: Mlp,
  norm: { mu: Float32Array; sigma: Float32Array },
  classes: readonly ClassId[],
  meta: ModelJSON["meta"],
): ModelJSON {
  return {
    version: 1,
    featureDim: mlp.inDim,
    classes,
    arch: { hidden: mlp.hidden },
    norm: { mu: f32ToB64(norm.mu), sigma: f32ToB64(norm.sigma) },
    W1: f32ToB64(mlp.W1),
    b1: f32ToB64(mlp.b1),
    W2: f32ToB64(mlp.W2),
    b2: f32ToB64(mlp.b2),
    meta,
  };
}

export function modelFromJSON(m: ModelJSON): {
  mlp: Mlp;
  norm: { mu: Float32Array; sigma: Float32Array };
} {
  const mlp = new Mlp(m.featureDim, m.arch.hidden, m.classes.length);
  mlp.W1.set(b64ToF32(m.W1));
  mlp.b1.set(b64ToF32(m.b1));
  mlp.W2.set(b64ToF32(m.W2));
  mlp.b2.set(b64ToF32(m.b2));
  return { mlp, norm: { mu: b64ToF32(m.norm.mu), sigma: b64ToF32(m.norm.sigma) } };
}
