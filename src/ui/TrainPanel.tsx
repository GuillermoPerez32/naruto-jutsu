import { useEffect, useRef, useState } from "react";
import { SEALS, SEAL_ES, type ClassId, type SealId } from "../catalog/index.ts";
import { countByClass, toRecord, type SampleRecord } from "../ml/dataset.ts";
import { canonicalizeHands } from "../vision/landmarker.ts";
import type { HandLandmarkerResult } from "@mediapipe/tasks-vision";

const sealIcon = (id: string) => new URL(`../assets/seals/${id}.webp`, import.meta.url).href;

/** Muestras por clase que se consideran suficientes. */
const TARGET_PER_CLASS = 150;
/** Segundos de captura de transiciones por tanda. */
const NULL_BURST_S = 20;

/** Estado del entrenamiento que el panel muestra; el worker vive en App. */
export type TrainUi =
  | { phase: "idle" }
  | { phase: "training"; epoch: number; epochs: number; valAcc: number }
  | { phase: "done"; valAccuracy: number; notes: string[] }
  | { phase: "error"; message: string };

interface Props {
  latest: React.RefObject<HandLandmarkerResult | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  rows: SampleRecord[];
  onAdd: (rows: SampleRecord[]) => void;
  onClear: () => void;
  onTrain: () => void;
  train: TrainUi;
  onClose: () => void;
}

type Capture =
  | { kind: "idle" }
  | { kind: "counting"; cls: ClassId; left: number }
  | { kind: "recording"; cls: ClassId; got: number; until: number };

/**
 * Modo entrenamiento: graba muestras de cada sello y de las transiciones.
 *
 * La captura de transiciones no es opcional ni secundaria: entrena la clase `null`
 * con la basura ESTRUCTURADA que aparece entre sellos. Un Tigre a medio formar se
 * parece genuinamente un 80% a Tigre y ningún umbral de confianza lo salva.
 */
const COUNTDOWN_S = 3;
/** Duración de una tanda de un sello, si no se llega antes a TARGET_PER_CLASS. */
const SEAL_BURST_MS = 8000;

export function TrainPanel({ latest, videoRef, rows, onAdd, onClear, onTrain, train, onClose }: Props) {
  const training = train.phase === "training";
  const [capture, setCapture] = useState<Capture>({ kind: "idle" });
  const buffer = useRef<SampleRecord[]>([]);
  const deadline = useRef(0);
  const counts = countByClass(rows);

  useEffect(() => {
    if (capture.kind === "idle") return;

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const now = performance.now();

      if (capture.kind === "counting") {
        const left = Math.ceil((deadline.current - now) / 1000);
        if (left <= 0) {
          deadline.current = now + (capture.cls === "null" ? NULL_BURST_S * 1000 : SEAL_BURST_MS);
          setCapture({ kind: "recording", cls: capture.cls, got: 0, until: deadline.current });
        } else if (left !== capture.left) {
          setCapture({ ...capture, left });
        }
        return;
      }

      const video = videoRef.current;
      const pair = latest.current && canonicalizeHands(latest.current);
      // Sin dos manos no se guarda nada: no es un sello ni una transición útil, y
      // meter ruido en la clase `null` la haría inútil.
      if (pair && video?.videoWidth) {
        buffer.current.push(toRecord(capture.cls, pair, video.videoWidth / video.videoHeight));
      }
      const full = capture.cls !== "null" && buffer.current.length >= TARGET_PER_CLASS;
      if (now >= capture.until || full) {
        onAdd(buffer.current);
        buffer.current = [];
        setCapture({ kind: "idle" });
      } else if (buffer.current.length !== capture.got) {
        setCapture({ ...capture, got: buffer.current.length });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [capture, latest, videoRef, onAdd]);

  const start = (cls: ClassId) => {
    buffer.current = [];
    deadline.current = performance.now() + COUNTDOWN_S * 1000;
    setCapture({ kind: "counting", cls, left: COUNTDOWN_S });
  };

  const nullCount = counts.get("null") ?? 0;
  const ready = SEALS.every((s) => (counts.get(s) ?? 0) >= 30) && nullCount >= 100;

  return (
    <div className="train">
      <header className="train__head">
        <div>
          <strong>Entrenamiento</strong>
          <div className="train__sub">{rows.length} muestras</div>
        </div>
        <button className="guide__close" onClick={onClose} aria-label="Cerrar">✕</button>
      </header>

      {capture.kind !== "idle" && (
        <div className="train__hud">
          {capture.kind === "counting" ? (
            <>
              <div className="train__big">{capture.left}</div>
              <div>Prepara: <strong>{label(capture.cls)}</strong></div>
            </>
          ) : (
            <>
              <div className="train__big">{capture.got}</div>
              <div>
                Grabando <strong>{label(capture.cls)}</strong>
                {capture.cls === "null"
                  ? " — mueve las manos entre sellos, poses a medias, manos en reposo"
                  : " — mantén el sello y gíralo un poco"}
              </div>
            </>
          )}
        </div>
      )}

      <div className="train__grid">
        {SEALS.map((s: SealId) => {
          const n = counts.get(s) ?? 0;
          return (
            <button
              key={s}
              className={`train__cell ${n >= 30 ? "train__cell--ok" : ""}`}
              disabled={capture.kind !== "idle" || training}
              onClick={() => start(s)}
            >
              <img src={sealIcon(s)} alt="" />
              <span className="train__name">{SEAL_ES[s]}</span>
              <span className="train__n">{n}</span>
              <span className="train__bar">
                <span style={{ width: `${Math.min(100, (n / TARGET_PER_CLASS) * 100)}%` }} />
              </span>
            </button>
          );
        })}
      </div>

      <button
        className={`train__null ${nullCount >= 100 ? "train__null--ok" : ""}`}
        disabled={capture.kind !== "idle" || training}
        onClick={() => start("null")}
      >
        Grabar transiciones ({NULL_BURST_S}s) — {nullCount} muestras
      </button>
      <p className="train__hint">
        Las transiciones enseñan al modelo qué <em>no</em> es un sello. Sin ellas
        confunde cualquier pose a medias con el sello más parecido.
      </p>

      <div className="train__actions">
        <button className="train__go" disabled={!ready || training} onClick={onTrain}>
          {training ? "Entrenando…" : "Entrenar modelo"}
        </button>
        <button className="train__clear" disabled={training} onClick={onClear}>
          Borrar dataset
        </button>
      </div>
      {!ready && (
        <p className="train__hint">
          Faltan muestras: mínimo 30 por sello y 100 de transiciones.
        </p>
      )}

      {train.phase === "training" && (
        <div className="train__progress">
          época {train.epoch}/{train.epochs} — validación {(train.valAcc * 100).toFixed(1)}%
          <span className="train__bar train__bar--wide">
            <span style={{ width: `${(train.epoch / train.epochs) * 100}%` }} />
          </span>
        </div>
      )}
      {train.phase === "done" && (
        <div className="train__result">
          <strong>Modelo entrenado: {(train.valAccuracy * 100).toFixed(1)}% en validación</strong>
          {train.notes.map((n, i) => (
            <div key={i} className="train__note">{n}</div>
          ))}
        </div>
      )}
      {train.phase === "error" && <div className="train__result train__result--err">{train.message}</div>}
    </div>
  );
}

const label = (c: ClassId) => (c === "null" ? "transiciones" : SEAL_ES[c]);
