import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHandTracking } from "./vision/useHandTracking.ts";
import { SkeletonOverlay } from "./vision/SkeletonOverlay.tsx";
import { JutsuList } from "./ui/JutsuList.tsx";
import { SealGuide, type GuideTarget } from "./ui/SealGuide.tsx";
import { TrainPanel } from "./ui/TrainPanel.tsx";
import { buildIndex, type Jutsu } from "./catalog/index.ts";
import type { SampleRecord } from "./ml/dataset.ts";
import { loadDataset, saveDataset, clearDataset } from "./ml/storage.ts";
import data from "./catalog/jutsu.data.json";
import "./App.css";

const ALL = data as unknown as Jutsu[];

function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const { status, latest, fps } = useHandTracking(videoRef);
  const [guide, setGuide] = useState<GuideTarget | null>(null);
  const [showTrain, setShowTrain] = useState(false);
  const [rows, setRows] = useState<SampleRecord[]>([]);

  // Todavía no se consulta: se construye ya para que sus validaciones corran al
  // arrancar, no la primera vez que la FSM cierre una secuencia.
  useMemo(() => buildIndex(ALL), []);

  useEffect(() => {
    loadDataset().then((d) => setRows(d.rows));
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

  return (
    <div className="app">
      <main className="stage">
        <video ref={videoRef} playsInline muted className="stage__video" />
        <SkeletonOverlay latest={latest} />

        {status.kind !== "running" && (
          <div className="stage__notice">
            {status.kind === "loading" ? "Iniciando cámara y modelo…" : `Error: ${status.message}`}
          </div>
        )}
        {status.kind === "running" && <div className="stage__fps">{fps} fps</div>}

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
            onTrain={() => {}}
            training={false}
            onClose={() => setShowTrain(false)}
          />
        )}

        <SealGuide target={guide} onClose={() => setGuide(null)} />
      </main>

      <JutsuList all={ALL} onShowSeals={(jutsu, focus) => setGuide({ jutsu, focus })} />
    </div>
  );
}

export default App;
