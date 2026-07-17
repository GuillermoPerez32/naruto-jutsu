import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { useHandTracking } from "./vision/useHandTracking.ts";
import { SkeletonOverlay } from "./vision/SkeletonOverlay.tsx";
import { canonicalizeHands } from "./vision/landmarker.ts";
import { JutsuList } from "./ui/JutsuList.tsx";
import { SealGuide, type GuideTarget } from "./ui/SealGuide.tsx";
import { TrainPanel, type TrainUi } from "./ui/TrainPanel.tsx";
import { DetectHud } from "./ui/DetectHud.tsx";
import { buildIndex, SEAL_ES, type Jutsu } from "./catalog/index.ts";
import type { SampleRecord } from "./ml/dataset.ts";
import { loadDataset, saveDataset, clearDataset, loadUserModel, saveUserModel } from "./ml/storage.ts";
import { SealClassifier } from "./ml/classifier.ts";
import type { WorkerOut } from "./ml/train.worker.ts";
import { SealFsm, type FsmOutput } from "./detect/fsm.ts";
import { VfxEngine } from "./vfx/engine.ts";
import { vfxFor } from "./vfx/presets.ts";
import { CLASSES } from "./catalog/seals.ts";
import data from "./catalog/jutsu.data.json";
import "./App.css";

const ALL = data as unknown as Jutsu[];

/** Punto medio de todos los landmarks visibles, en coordenadas 0..1 del frame. */
function midpointOf(result: HandLandmarkerResult): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let n = 0;
  for (const hand of result.landmarks) {
    for (const p of hand) {
      x += p.x;
      y += p.y;
      n++;
    }
  }
  return n ? { x: x / n, y: y / n } : { x: 0.5, y: 0.5 };
}

function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [guide, setGuide] = useState<GuideTarget | null>(null);
  const [showTrain, setShowTrain] = useState(false);
  const [rows, setRows] = useState<SampleRecord[]>([]);
  const [train, setTrain] = useState<TrainUi>({ phase: "idle" });
  const [hasModel, setHasModel] = useState(false);
  const [banner, setBanner] = useState<{ names: string[]; ids: string[] } | null>(null);

  const index = useMemo(() => buildIndex(ALL), []);

  const classifierRef = useRef<SealClassifier | null>(null);
  const fsmRef = useRef<SealFsm | null>(null);
  if (!fsmRef.current) fsmRef.current = new SealFsm(index);
  const fsmOutRef = useRef<FsmOutput | null>(null);
  const lastTsRef = useRef(0);
  const vfxCanvasRef = useRef<HTMLCanvasElement>(null);
  const vfxRef = useRef<VfxEngine | null>(null);
  const bannerTimer = useRef(0);
  const workerRef = useRef<Worker | null>(null);

  // --- cadena de detección, por frame: canonicalizar → featurizar+MLP → FSM ---
  const onFrame = useCallback(
    (result: HandLandmarkerResult, ts: number) => {
      const clf = classifierRef.current;
      const fsm = fsmRef.current;
      if (!clf || !fsm) return;

      const dt = lastTsRef.current ? ts - lastTsRef.current : 33;
      lastTsRef.current = ts;

      const video = videoRef.current;
      const aspect = video && video.videoWidth ? video.videoWidth / video.videoHeight : 16 / 9;
      const pair = canonicalizeHands(result);
      const out = fsm.update(clf.probs(pair, aspect), dt);
      fsmOutRef.current = out;

      if (out.fired) {
        const jutsu = out.fired
          .map((id) => index.byId.get(id))
          .filter((j): j is Jutsu => Boolean(j));
        if (jutsu.length > 0) {
          const mid = midpointOf(result);
          vfxRef.current?.fire(vfxFor(jutsu[0]), mid.x, mid.y);
          setBanner({ names: jutsu.map((j) => j.names.es ?? j.names.romaji), ids: [...out.fired] });
          window.clearTimeout(bannerTimer.current);
          bannerTimer.current = window.setTimeout(() => setBanner(null), 2600);
        }
      }
    },
    [index],
  );

  const { status, latest, fps } = useHandTracking(videoRef, onFrame);

  useEffect(() => {
    loadDataset().then((d) => setRows(d.rows));
    loadUserModel().then((raw) => {
      if (raw === null) return;
      const clf = SealClassifier.fromJSON(raw);
      if (clf) {
        classifierRef.current = clf;
        setHasModel(true);
      }
    });
  }, []);

  useEffect(() => {
    if (!vfxCanvasRef.current) return;
    vfxRef.current = new VfxEngine(vfxCanvasRef.current);
    return () => vfxRef.current?.dispose();
  }, []);

  const addRows = useCallback((added: SampleRecord[]) => {
    setRows((prev) => {
      const next = [...prev, ...added];
      void saveDataset(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    void clearDataset();
    setRows([]);
  }, []);

  const startTrain = useCallback(() => {
    workerRef.current?.terminate();
    const w = new Worker(new URL("./ml/train.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = w;
    setTrain({ phase: "training", epoch: 0, epochs: 0, valAcc: 0 });

    w.onmessage = (e: MessageEvent<WorkerOut>) => {
      const m = e.data;
      if (m.type === "epoch") {
        setTrain({ phase: "training", epoch: m.epoch, epochs: m.epochs, valAcc: m.valAcc });
      } else if (m.type === "done") {
        void saveUserModel(m.model);
        const clf = SealClassifier.fromJSON(m.model);
        if (clf) {
          classifierRef.current = clf;
          setHasModel(true);
        }
        // Las confusiones que importan, no la métrica global: la celda
        // Tigre/Carnero/Serpiente es el criterio del plan.
        const notes: string[] = [];
        const conf = m.stats.confusion;
        const cells: { a: number; b: number; n: number }[] = [];
        for (let a = 0; a < conf.length; a++) {
          for (let b = 0; b < conf.length; b++) {
            if (a !== b && conf[a][b] > 0) cells.push({ a, b, n: conf[a][b] });
          }
        }
        cells.sort((x, y) => y.n - x.n);
        for (const c of cells.slice(0, 3)) {
          const name = (k: number) => (CLASSES[k] === "null" ? "transición" : SEAL_ES[CLASSES[k] as keyof typeof SEAL_ES]);
          notes.push(`confunde ${name(c.a)} → ${name(c.b)} (${c.n})`);
        }
        if (notes.length === 0) notes.push("sin confusiones en validación");
        setTrain({ phase: "done", valAccuracy: m.stats.valAccuracy, notes });
        w.terminate();
      } else {
        setTrain({ phase: "error", message: m.message });
        w.terminate();
      }
    };
    w.postMessage({ rows });
  }, [rows]);

  const getFsmOut = useCallback(() => fsmOutRef.current, []);

  return (
    <div className="app">
      <main className="stage">
        <video ref={videoRef} playsInline muted className="stage__video" />
        <SkeletonOverlay latest={latest} />
        <canvas ref={vfxCanvasRef} className="overlay" />

        {status.kind !== "running" && (
          <div className="stage__notice">
            {status.kind === "loading" ? "Iniciando cámara y modelo…" : `Error: ${status.message}`}
          </div>
        )}
        {status.kind === "running" && <div className="stage__fps">{fps} fps</div>}
        {status.kind === "running" && !hasModel && (
          <div className="stage__nomodel">Sin modelo entrenado: pulsa «Entrenar» y graba tus sellos.</div>
        )}

        <DetectHud get={getFsmOut} byId={index.byId} />

        {banner && (
          <div className="stage__banner">
            {banner.names.map((n) => (
              <div key={n} className="stage__banner-name">{n}</div>
            ))}
          </div>
        )}

        {!showTrain && (
          <button className="stage__train" onClick={() => setShowTrain(true)}>
            Entrenar
          </button>
        )}
        {showTrain && (
          <TrainPanel
            latest={latest}
            videoRef={videoRef}
            rows={rows}
            onAdd={addRows}
            onClear={clear}
            onTrain={startTrain}
            train={train}
            onClose={() => setShowTrain(false)}
          />
        )}

        <SealGuide target={guide} onClose={() => setGuide(null)} />
      </main>

      <JutsuList
        all={ALL}
        highlighted={banner?.ids ?? []}
        onShowSeals={(jutsu, focus) => setGuide({ jutsu, focus })}
      />
    </div>
  );
}

export default App;
