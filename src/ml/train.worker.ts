import { trainModel, DEFAULT_TRAIN, type EpochStats, type TrainStats } from "./trainer.ts";
import type { ModelJSON } from "./mlp.ts";
import type { SampleRecord } from "./dataset.ts";

/**
 * El entrenamiento corre en un worker para no congelar la UI (~5-15 s de CPU).
 * Los postMessage desde un worker ocupado se encolan y entregan igual, así que
 * el bucle puede ser síncrono.
 */

export type WorkerIn = { rows: SampleRecord[] };
export type WorkerOut =
  | ({ type: "epoch" } & EpochStats)
  | { type: "done"; model: ModelJSON; stats: TrainStats }
  | { type: "error"; message: string };

const wk = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null;
  postMessage: (m: WorkerOut) => void;
};

wk.onmessage = (e) => {
  try {
    const { model, stats } = trainModel(e.data.rows, DEFAULT_TRAIN, (s) =>
      wk.postMessage({ type: "epoch", ...s }),
    );
    wk.postMessage({ type: "done", model, stats });
  } catch (err) {
    wk.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
