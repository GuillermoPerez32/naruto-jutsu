import { useEffect, useRef, useState } from "react";
import type { HandLandmarker, HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { createHandLandmarker } from "./landmarker.ts";

export type TrackingStatus =
  | { kind: "loading" }
  | { kind: "running" }
  | { kind: "error"; message: string };

export interface Tracking {
  status: TrackingStatus;
  /** Último resultado. Es una ref: cambia cada frame y no debe re-renderizar React. */
  latest: React.RefObject<HandLandmarkerResult | null>;
  fps: number;
}

/**
 * Arranca la webcam y el bucle de detección sobre el `video` dado.
 *
 * El frame se le pasa al modelo SIN espejar: MediaPipe invierte las etiquetas de
 * handedness si se espeja antes de inferir. El espejo es sólo CSS en el preview.
 */
export function useHandTracking(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  onFrame?: (result: HandLandmarkerResult, ts: number) => void,
): Tracking {
  const [status, setStatus] = useState<TrackingStatus>({ kind: "loading" });
  const [fps, setFps] = useState(0);
  const latest = useRef<HandLandmarkerResult | null>(null);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let landmarker: HandLandmarker | null = null;
    let raf = 0;
    let cancelled = false;

    (async () => {
      try {
        const [mp, s] = await Promise.all([
          createHandLandmarker(),
          navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          }),
        ]);
        if (cancelled) {
          mp.close();
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        landmarker = mp;
        stream = s;

        const video = videoRef.current!;
        video.srcObject = s;
        await video.play();
        setStatus({ kind: "running" });

        let lastVideoTime = -1;
        let frames = 0;
        let fpsWindowStart = performance.now();

        const loop = () => {
          if (cancelled) return;
          raf = requestAnimationFrame(loop);

          // `detectForVideo` lanza si se le da dos veces el mismo timestamp.
          if (video.currentTime === lastVideoTime || video.readyState < 2) return;
          lastVideoTime = video.currentTime;

          const ts = performance.now();
          const result = landmarker!.detectForVideo(video, ts);
          latest.current = result;
          onFrameRef.current?.(result, ts);

          frames++;
          if (ts - fpsWindowStart >= 1000) {
            setFps(Math.round((frames * 1000) / (ts - fpsWindowStart)));
            frames = 0;
            fpsWindowStart = ts;
          }
        };
        raf = requestAnimationFrame(loop);
      } catch (e) {
        if (!cancelled) setStatus({ kind: "error", message: (e as Error).message });
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      landmarker?.close();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [videoRef]);

  return { status, latest, fps };
}
