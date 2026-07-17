import type { JutsuIndex } from "../catalog/index.ts";
import { CLASSES, type SealId } from "../catalog/seals.ts";

export const NULL_IDX = CLASSES.indexOf("null");

/**
 * Constantes de la máquina temporal. Todas en ms.
 *
 * T_SEQ_MAX_MS está en 40 s, no en los 12 s del plan original: el catálogo real
 * tiene un jutsu detectable de 30 sellos (Kekkaimon Gofūjutsu) y a ~1,2 s por
 * sello no cabe en 12.
 */
export const FSM = {
  /** Umbral sobre el softmax suavizado para considerar una clase activa. */
  T_ACCEPT: 0.7,
  /** Constante de tiempo del EMA. τ=80ms ≈ ventana efectiva de 5 frames a 30fps. */
  TAU_SMOOTH_MS: 80,
  /** Hold limpio para comprometer un sello (~7 frames a 30fps). */
  T_HOLD_MS: 220,
  /** Hold más estricto cuando se repite el sello inmediatamente anterior. */
  T_HOLD_REPEAT_MS: 320,
  /** El hold se fuga al doble de velocidad de la que acumula. */
  LEAK_RATIO: 2,
  /** No-c sostenido este tiempo ⇒ el sello se soltó. */
  T_RELEASE_MS: 120,
  /** Tras soltar, el mismo sello no puede recomprometerse durante este tiempo. */
  T_REARM_MS: 150,
  /** Hay que ver null explícito este tiempo antes de permitir una repetición. */
  T_NULL_FOR_REPEAT_MS: 80,
  /** GAP sin actividad ⇒ reset de secuencia. */
  T_GAP_MAX_MS: 2500,
  /** Timeout absoluto de secuencia. */
  T_SEQ_MAX_MS: 40000,
  /** Espera antes de disparar un jutsu que además es prefijo propio de otro. */
  T_CONFIRM_MS: 900,
} as const;

export type FsmStateName = "IDLE" | "CANDIDATE" | "HELD" | "GAP";

type State =
  | { name: "IDLE" }
  | { name: "CANDIDATE"; cls: SealId; holdMs: number; prev: "IDLE" | "GAP"; gapCtx: GapCtx | null }
  | { name: "HELD"; cls: SealId; releaseMs: number; postMatch: boolean }
  | ({ name: "GAP" } & GapCtx);

interface GapCtx {
  lastSeal: SealId;
  gapMs: number;
  rearmMs: number;
  nullMs: number;
}

export interface FsmOutput {
  state: FsmStateName;
  seq: readonly SealId[];
  candidate: { cls: SealId; progress: number } | null;
  /** Qué jutsus siguen alcanzables. Cacheado: solo cambia cuando cambia `rev`. */
  onTrackFor: readonly { id: string; remaining: number; next: SealId }[];
  /** Jutsus completados pendientes de confirmación (son prefijo de otro). */
  pending: readonly string[] | null;
  /** One-shot: ids disparados en ESTE update (colisiones ⇒ varios a la vez). */
  fired: readonly string[] | null;
  /** Clase y confianza suavizadas, para depurar y para el HUD. */
  debug: { cls: SealId | "null"; conf: number };
  /** Aumenta con cada cambio discreto (commit/fire/reset): la UI re-renderiza solo entonces. */
  rev: number;
}

const MAX_ONTRACK = 8;

/**
 * Convierte el stream de softmax por frame en una secuencia de sellos y jutsus.
 *
 * El problema del sello repetido ("¿sigo sujetando Tigre o lo rehice?") se
 * resuelve estructuralmente: desde HELD no se puede comprometer nada. Repetir
 * exige HELD → GAP → CANDIDATE, y la arista HELD→GAP pide T_RELEASE_MS de que el
 * clasificador NO diga ese sello — imposible con las manos aún en él. Encima:
 * null explícito ≥ T_NULL_FOR_REPEAT_MS, rearm y hold reforzado.
 */
export class SealFsm {
  private readonly index: JutsuIndex;
  private readonly pbar = new Float32Array(CLASSES.length);
  private state: State = { name: "IDLE" };
  private seq: SealId[] = [];
  private seqAgeMs = 0;
  private lastCommitted: SealId | null = null;
  private pending: { ids: string[]; ageMs: number; depth: number } | null = null;
  private rev = 0;
  private onTrack: FsmOutput["onTrackFor"] = [];
  private fired: string[] | null = null;

  constructor(index: JutsuIndex) {
    this.index = index;
    this.pbar[NULL_IDX] = 1;
    // Sin esto, onTrackFor([]) queda en [] hasta el primer commit, en vez de
    // reflejar que con la secuencia vacía todos los jutsus son alcanzables.
    this.bump();
  }

  reset(): void {
    this.state = { name: "IDLE" };
    this.seq = [];
    this.seqAgeMs = 0;
    this.lastCommitted = null;
    this.pending = null;
    this.bump();
  }

  update(probs: Float32Array, dtMs: number): FsmOutput {
    this.fired = null;
    const dt = Math.min(Math.max(dtMs, 1), 100);

    // --- capa 1: suavizado EMA sobre el softmax completo, no sobre etiquetas.
    // α depende de dt: los frames se caen, y un α fijo cambiaría τ en silencio.
    const alpha = 1 - Math.exp(-dt / FSM.TAU_SMOOTH_MS);
    let best = 0;
    for (let i = 0; i < this.pbar.length; i++) {
      this.pbar[i] = alpha * probs[i] + (1 - alpha) * this.pbar[i];
      if (this.pbar[i] > this.pbar[best]) best = i;
    }
    const conf = this.pbar[best];
    const cls: SealId | "null" =
      best === NULL_IDX || conf < FSM.T_ACCEPT ? "null" : (CLASSES[best] as SealId);

    // --- relojes globales ---
    if (this.seq.length > 0) this.seqAgeMs += dt;
    // El de confirmación se pausa en CANDIDATE: el usuario está formando el
    // siguiente sello y no hay que dispararle el prefijo debajo de las manos.
    if (this.pending && this.state.name !== "CANDIDATE") this.pending.ageMs += dt;
    if (this.pending && this.pending.ageMs >= FSM.T_CONFIRM_MS) {
      this.fire(this.pending.ids);
    }
    if (this.seq.length > 0 && this.seqAgeMs >= FSM.T_SEQ_MAX_MS) {
      this.resolveAndReset();
    }

    // --- capa 2: la máquina ---
    const s = this.state;
    switch (s.name) {
      case "IDLE":
        if (cls !== "null") {
          this.state = { name: "CANDIDATE", cls, holdMs: dt, prev: "IDLE", gapCtx: null };
        }
        break;

      case "CANDIDATE": {
        if (cls === s.cls) {
          s.holdMs += dt;
        } else if (cls !== "null") {
          // Cambio de objetivo: se empieza de cero con el nuevo.
          this.state = { name: "CANDIDATE", cls, holdMs: dt, prev: s.prev, gapCtx: s.gapCtx };
          break;
        } else {
          // Integrador con fugas: un frame malo cuesta LEAK_RATIO frames de
          // progreso; la ambigüedad sostenida nunca compromete.
          s.holdMs -= FSM.LEAK_RATIO * dt;
        }

        if (s.holdMs <= 0) {
          this.state = s.prev === "GAP" && s.gapCtx ? { name: "GAP", ...s.gapCtx } : { name: "IDLE" };
        } else if (s.holdMs >= this.requiredHold(s.cls)) {
          this.commit(s.cls);
        }
        break;
      }

      case "HELD": {
        if (cls === s.cls) s.releaseMs = 0;
        else s.releaseMs += dt;

        if (s.releaseMs >= FSM.T_RELEASE_MS) {
          // Tras un disparo no hay secuencia que continuar: a IDLE directo.
          this.state = s.postMatch
            ? { name: "IDLE" }
            : { name: "GAP", lastSeal: s.cls, gapMs: 0, rearmMs: FSM.T_REARM_MS, nullMs: 0 };
        }
        break;
      }

      case "GAP": {
        s.gapMs += dt;
        s.rearmMs = Math.max(0, s.rearmMs - dt);
        if (cls === "null") s.nullMs += dt;

        if (cls !== "null") {
          const isRepeat = cls === s.lastSeal;
          const blocked = isRepeat && (s.rearmMs > 0 || s.nullMs < FSM.T_NULL_FOR_REPEAT_MS);
          if (!blocked) {
            const { lastSeal, gapMs, rearmMs, nullMs } = s;
            this.state = {
              name: "CANDIDATE",
              cls,
              holdMs: dt,
              prev: "GAP",
              gapCtx: { lastSeal, gapMs, rearmMs, nullMs },
            };
          }
        } else if (s.gapMs >= FSM.T_GAP_MAX_MS) {
          this.resolveAndReset();
        }
        break;
      }
    }

    const candidate =
      this.state.name === "CANDIDATE"
        ? {
            cls: this.state.cls,
            progress: Math.min(1, this.state.holdMs / this.requiredHold(this.state.cls)),
          }
        : null;

    return {
      state: this.state.name,
      seq: this.seq,
      candidate,
      onTrackFor: this.onTrack,
      pending: this.pending ? this.pending.ids : null,
      fired: this.fired,
      debug: { cls, conf },
      rev: this.rev,
    };
  }

  private requiredHold(c: SealId): number {
    return c === this.lastCommitted ? FSM.T_HOLD_REPEAT_MS : FSM.T_HOLD_MS;
  }

  private commit(c: SealId): void {
    this.lastCommitted = c;
    this.seq.push(c);
    if (this.seq.length === 1) this.seqAgeMs = 0;

    let postMatch = false;
    const node = this.index.walk(this.seq);

    if (!node) {
      // La secuencia dejó de ser prefijo de nada. Si había un jutsu completado
      // esperando confirmación, este sello extra NO era su continuación: se
      // dispara ya. Después, backtrack al sufijo válido más largo en vez de
      // resetear — un sello espurio no obliga a rehacer los seis anteriores.
      if (this.pending) {
        this.fireIds(this.pending.ids);
        this.pending = null;
        this.seq = this.index.walk([c]) ? [c] : [];
      } else {
        this.seq = this.index.longestValidSuffix(this.seq);
      }
      this.seqAgeMs = 0;
    } else {
      // Cualquier commit válido más profundo que el pending lo supera: el
      // usuario va a por el jutsu largo.
      if (this.pending && this.seq.length > this.pending.depth) this.pending = null;

      if (node.terminal.length > 0) {
        if (node.children.size === 0) {
          // Match inequívoco. `terminal` puede traer varios ids: hay 16
          // colisiones reales (Gōkakyū y Gamayu Endan comparten los 6 sellos).
          this.fireIds(node.terminal);
          postMatch = true;
        } else {
          // También es prefijo de otro más largo: no disparar todavía.
          this.pending = { ids: [...node.terminal], ageMs: 0, depth: this.seq.length };
        }
      }
    }

    this.state = { name: "HELD", cls: c, releaseMs: 0, postMatch };
    this.bump();
  }

  /** Dispara ids y limpia la secuencia. */
  private fireIds(ids: readonly string[]): void {
    this.fired = [...ids];
    this.seq = [];
    this.seqAgeMs = 0;
    this.pending = null;
    this.bump();
  }

  /** Disparo asíncrono (confirmación/timeout), fuera de un commit. */
  private fire(ids: readonly string[]): void {
    this.fireIds(ids);
    if (this.state.name !== "HELD") this.state = { name: "IDLE" };
  }

  private resolveAndReset(): void {
    if (this.pending) this.fireIds(this.pending.ids);
    this.seq = [];
    this.seqAgeMs = 0;
    this.pending = null;
    this.lastCommitted = null;
    if (this.state.name === "GAP") this.state = { name: "IDLE" };
    this.bump();
  }

  private bump(): void {
    this.rev++;
    this.onTrack = this.index
      .onTrackFor(this.seq)
      .slice(0, MAX_ONTRACK)
      .map((t) => ({ id: t.jutsu.id, remaining: t.remaining, next: t.next }));
  }
}
