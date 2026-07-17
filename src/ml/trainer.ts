import { FEATURE_DIM, featurize, fitNormalizer, applyNormalizer, pairFromRaw } from "../vision/features.ts";
import { CLASSES, type ClassId } from "../catalog/seals.ts";
import { augmentRecord } from "./augment.ts";
import { Mlp, modelToJSON, type ModelJSON } from "./mlp.ts";
import type { SampleRecord } from "./dataset.ts";

export interface TrainConfig {
  hidden: number;
  epochs: number;
  batchSize: number;
  lr: number;
  beta1: number;
  beta2: number;
  weightDecay: number;
  dropout: number;
  valSplit: number;
  /** Augmentaciones extra por muestra de train (además de la original). */
  augmentPerSample: number;
  /** Tope de muestras por clase antes de augmentar, para acotar el tiempo. */
  capPerClass: number;
  /** Épocas sin mejora en validación antes de parar. */
  patience: number;
  seed: number;
}

/**
 * El plan pedía 150 épocas y augmentación ×5, pero su estimación de coste estaba
 * mal por ×1000 (30 GFLOP reales son ~86 GMAC con backward): en JS eso son
 * decenas de segundos, no 2 s. Estos valores mantienen el entrenamiento en unos
 * segundos con early stopping, que en la práctica converge igual.
 */
export const DEFAULT_TRAIN: TrainConfig = {
  hidden: 48,
  epochs: 80,
  batchSize: 32,
  lr: 1e-3,
  beta1: 0.9,
  beta2: 0.999,
  weightDecay: 1e-4,
  dropout: 0.2,
  valSplit: 0.2,
  augmentPerSample: 3,
  capPerClass: 300,
  patience: 12,
  seed: 42,
};

export interface EpochStats {
  epoch: number;
  epochs: number;
  loss: number;
  valAcc: number;
}

export interface TrainStats {
  valAccuracy: number;
  perClassF1: Partial<Record<ClassId, number>>;
  /** [real][predicha], en el orden de CLASSES. */
  confusion: number[][];
  trainSamples: number;
  valSamples: number;
  epochsRun: number;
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

function shuffleInPlace<T>(a: T[], rnd: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const featOf = (r: SampleRecord): Float32Array =>
  featurize(pairFromRaw(r.imgL, r.imgR, r.wrlL, r.wrlR), r.aspect);

export function trainModel(
  rows: readonly SampleRecord[],
  cfg: TrainConfig = DEFAULT_TRAIN,
  onEpoch?: (s: EpochStats) => void,
): { model: ModelJSON; stats: TrainStats } {
  const rnd = mulberry32(cfg.seed);
  const K = CLASSES.length;

  // --- split estratificado ANTES de balancear y augmentar: en validación solo
  // entran muestras originales, o la métrica estaría contaminada. ---
  const byClass = new Map<ClassId, SampleRecord[]>();
  for (const r of rows) {
    if (!byClass.has(r.cls)) byClass.set(r.cls, []);
    byClass.get(r.cls)!.push(r);
  }

  const trainByClass = new Map<ClassId, SampleRecord[]>();
  const val: SampleRecord[] = [];
  for (const [cls, list] of byClass) {
    if (list.length < 4) continue; // sin mínimo no hay ni train ni val fiables
    shuffleInPlace(list, rnd);
    const nVal = Math.max(1, Math.round(list.length * cfg.valSplit));
    val.push(...list.slice(0, nVal));
    trainByClass.set(cls, list.slice(nVal));
  }
  if (trainByClass.size < 2) throw new Error("hacen falta al menos 2 clases con ≥4 muestras");

  // --- balanceo por remuestreo: sin él, la clase null (que se graba en tandas
  // largas) dominaría la pérdida. ---
  const target = Math.min(cfg.capPerClass, Math.max(...[...trainByClass.values()].map((l) => l.length)));
  const trainRecs: SampleRecord[] = [];
  for (const list of trainByClass.values()) {
    for (let i = 0; i < target; i++) trainRecs.push(list[i % list.length]);
  }

  // --- augmentación ×(1+N), solo en train ---
  const X: Float32Array[] = [];
  const Y: number[] = [];
  for (const r of trainRecs) {
    X.push(featOf(r));
    Y.push(CLASSES.indexOf(r.cls));
    for (let a = 0; a < cfg.augmentPerSample; a++) {
      X.push(featOf(augmentRecord(r, rnd)));
      Y.push(CLASSES.indexOf(r.cls));
    }
  }
  const XV = val.map(featOf);
  const YV = val.map((r) => CLASSES.indexOf(r.cls));

  // --- normalizador ajustado SOLO con train, congelado en el modelo ---
  const norm = fitNormalizer(X);
  for (const x of X) applyNormalizer(x, norm, x);
  for (const x of XV) applyNormalizer(x, norm, x);

  // --- Adam + dropout invertido ---
  const mlp = new Mlp(FEATURE_DIM, cfg.hidden, K, rnd);
  const grads = {
    W1: new Float32Array(mlp.W1.length),
    b1: new Float32Array(mlp.b1.length),
    W2: new Float32Array(mlp.W2.length),
    b2: new Float32Array(mlp.b2.length),
  };
  const adamM = {
    W1: new Float32Array(mlp.W1.length),
    b1: new Float32Array(mlp.b1.length),
    W2: new Float32Array(mlp.W2.length),
    b2: new Float32Array(mlp.b2.length),
  };
  const adamV = {
    W1: new Float32Array(mlp.W1.length),
    b1: new Float32Array(mlp.b1.length),
    W2: new Float32Array(mlp.W2.length),
    b2: new Float32Array(mlp.b2.length),
  };

  const H = cfg.hidden;
  const z1 = new Float32Array(H);
  const a1 = new Float32Array(H);
  const p = new Float32Array(K);
  const da1 = new Float32Array(H);
  const mask = new Uint8Array(H);
  const hidBuf = new Float32Array(H);
  const outBuf = new Float32Array(K);
  const dropScale = 1 / (1 - cfg.dropout);

  let adamT = 0;
  const step = (g: Float32Array, m: Float32Array, v: Float32Array, w: Float32Array, decay: boolean, batchN: number) => {
    const { lr, beta1, beta2, weightDecay } = cfg;
    const bc1 = 1 - beta1 ** adamT;
    const bc2 = 1 - beta2 ** adamT;
    for (let i = 0; i < w.length; i++) {
      const gi = g[i] / batchN;
      m[i] = beta1 * m[i] + (1 - beta1) * gi;
      v[i] = beta2 * v[i] + (1 - beta2) * gi * gi;
      w[i] -= lr * (m[i] / bc1 / (Math.sqrt(v[i] / bc2) + 1e-8) + (decay ? weightDecay * w[i] : 0));
      g[i] = 0;
    }
  };

  const evalAcc = (): number => {
    let ok = 0;
    for (let i = 0; i < XV.length; i++) {
      mlp.probs(XV[i], outBuf, hidBuf);
      let best = 0;
      for (let k = 1; k < K; k++) if (outBuf[k] > outBuf[best]) best = k;
      if (best === YV[i]) ok++;
    }
    return XV.length ? ok / XV.length : 0;
  };

  const order = X.map((_, i) => i);
  let bestAcc = -1;
  let bestW = mlp.snapshot();
  let sinceBest = 0;
  let epochsRun = 0;

  for (let epoch = 1; epoch <= cfg.epochs; epoch++) {
    shuffleInPlace(order, rnd);
    let loss = 0;

    for (let b = 0; b < order.length; b += cfg.batchSize) {
      const end = Math.min(b + cfg.batchSize, order.length);
      for (let s = b; s < end; s++) {
        const x = X[order[s]];
        const y = Y[order[s]];

        // forward con dropout invertido en la capa oculta
        for (let j = 0; j < H; j++) {
          let acc = mlp.b1[j];
          const row = j * FEATURE_DIM;
          for (let i = 0; i < FEATURE_DIM; i++) acc += mlp.W1[row + i] * x[i];
          z1[j] = acc;
          const keep = rnd() >= cfg.dropout;
          mask[j] = keep ? 1 : 0;
          a1[j] = keep && acc > 0 ? acc * dropScale : 0;
        }
        for (let o = 0; o < K; o++) {
          let acc = mlp.b2[o];
          const row = o * H;
          for (let j = 0; j < H; j++) acc += mlp.W2[row + j] * a1[j];
          p[o] = acc;
        }
        // softmax + cross-entropy
        let max = -Infinity;
        for (let o = 0; o < K; o++) if (p[o] > max) max = p[o];
        let sum = 0;
        for (let o = 0; o < K; o++) {
          p[o] = Math.exp(p[o] - max);
          sum += p[o];
        }
        for (let o = 0; o < K; o++) p[o] /= sum;
        loss += -Math.log(Math.max(p[y], 1e-12));

        // backward: dz2 = p − onehot(y)
        p[y] -= 1;
        da1.fill(0);
        for (let o = 0; o < K; o++) {
          const dz2 = p[o];
          const row = o * H;
          grads.b2[o] += dz2;
          for (let j = 0; j < H; j++) {
            grads.W2[row + j] += dz2 * a1[j];
            da1[j] += mlp.W2[row + j] * dz2;
          }
        }
        for (let j = 0; j < H; j++) {
          const dz1 = mask[j] && z1[j] > 0 ? da1[j] * dropScale : 0;
          if (dz1 === 0) continue;
          grads.b1[j] += dz1;
          const row = j * FEATURE_DIM;
          for (let i = 0; i < FEATURE_DIM; i++) grads.W1[row + i] += dz1 * x[i];
        }
      }

      adamT++;
      const n = end - b;
      step(grads.W1, adamM.W1, adamV.W1, mlp.W1, true, n);
      step(grads.b1, adamM.b1, adamV.b1, mlp.b1, false, n);
      step(grads.W2, adamM.W2, adamV.W2, mlp.W2, true, n);
      step(grads.b2, adamM.b2, adamV.b2, mlp.b2, false, n);
    }

    epochsRun = epoch;
    const valAcc = evalAcc();
    onEpoch?.({ epoch, epochs: cfg.epochs, loss: loss / order.length, valAcc });

    if (valAcc > bestAcc) {
      bestAcc = valAcc;
      bestW = mlp.snapshot();
      sinceBest = 0;
    } else if (++sinceBest >= cfg.patience) {
      break;
    }
  }

  mlp.restore(bestW);

  // --- matriz de confusión y F1 con el mejor modelo ---
  const confusion = Array.from({ length: K }, () => new Array<number>(K).fill(0));
  for (let i = 0; i < XV.length; i++) {
    mlp.probs(XV[i], outBuf, hidBuf);
    let best = 0;
    for (let k = 1; k < K; k++) if (outBuf[k] > outBuf[best]) best = k;
    confusion[YV[i]][best]++;
  }
  const perClassF1: Partial<Record<ClassId, number>> = {};
  for (let k = 0; k < K; k++) {
    const tp = confusion[k][k];
    const fn = confusion[k].reduce((a, v) => a + v, 0) - tp;
    const fp = confusion.reduce((a, row) => a + row[k], 0) - tp;
    if (tp + fn === 0) continue; // clase ausente en validación
    perClassF1[CLASSES[k]] = (2 * tp) / Math.max(2 * tp + fp + fn, 1);
  }

  const stats: TrainStats = {
    valAccuracy: bestAcc,
    perClassF1,
    confusion,
    trainSamples: X.length,
    valSamples: XV.length,
    epochsRun,
  };

  const model = modelToJSON(mlp, norm, CLASSES, {
    trainedAt: new Date().toISOString(),
    samples: rows.length,
    valAccuracy: bestAcc,
    perClassF1,
  });

  return { model, stats };
}
