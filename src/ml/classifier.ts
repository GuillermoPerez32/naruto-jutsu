import { FEATURE_DIM, applyNormalizer, featurize, type Normalizer } from "../vision/features.ts";
import { CLASSES } from "../catalog/seals.ts";
import { Mlp, modelFromJSON, type ModelJSON } from "./mlp.ts";
import type { HandPair } from "../vision/landmarker.ts";

export const NULL_IDX = CLASSES.indexOf("null");

/**
 * Clasificador por frame. Buffers preasignados: corre a 30 fps sin allocs.
 *
 * El pre-gate geométrico vive aquí: con menos de dos manos (pair null) devuelve
 * `null` con confianza 1.0 sin tocar el MLP — los 12 sellos son a dos manos, así
 * que es un rechazador gratis de precisión perfecta.
 */
export class SealClassifier {
  private readonly feat = new Float32Array(FEATURE_DIM);
  private readonly z = new Float32Array(FEATURE_DIM);
  private readonly hid: Float32Array;
  private readonly out: Float32Array;

  private readonly mlp: Mlp;
  private readonly norm: Normalizer;
  readonly meta: ModelJSON["meta"];

  private constructor(mlp: Mlp, norm: Normalizer, meta: ModelJSON["meta"]) {
    this.mlp = mlp;
    this.norm = norm;
    this.meta = meta;
    this.hid = new Float32Array(mlp.hidden);
    this.out = new Float32Array(mlp.outDim);
  }

  /** Valida y construye. Devuelve null ante un modelo incompatible o corrupto. */
  static fromJSON(raw: unknown): SealClassifier | null {
    const m = raw as ModelJSON | null;
    if (!m || m.version !== 1) return null;
    // Si cambia el featurizado o el orden de clases, el modelo viejo es basura:
    // mejor descartarlo y reentrenar desde el dataset crudo retenido.
    if (m.featureDim !== FEATURE_DIM) return null;
    if (m.classes.length !== CLASSES.length || m.classes.some((c, i) => c !== CLASSES[i])) return null;
    try {
      const { mlp, norm } = modelFromJSON(m);
      return new SealClassifier(mlp, norm, m.meta);
    } catch {
      return null;
    }
  }

  /** Softmax de 13 dims sobre el frame. El buffer devuelto se reutiliza. */
  probs(pair: HandPair | null, aspect: number): Float32Array {
    if (!pair) {
      this.out.fill(0);
      this.out[NULL_IDX] = 1;
      return this.out;
    }
    featurize(pair, aspect, this.feat);
    applyNormalizer(this.feat, this.norm, this.z);
    return this.mlp.probs(this.z, this.out, this.hid);
  }
}
