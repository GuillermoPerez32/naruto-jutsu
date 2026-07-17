import { useEffect, useRef } from "react";
import type { HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { HAND_CONNECTIONS } from "./landmarker.ts";

/** Colores por ranura canónica, no por orden de detección: L siempre igual. */
const HAND_COLOR = ["#5ac8fa", "#ff9f0a"];

interface Props {
  latest: React.RefObject<HandLandmarkerResult | null>;
}

/**
 * Dibuja el esqueleto sobre el vídeo. Se espeja igual que el preview (scaleX(-1)
 * en CSS) para que coincida, aunque los landmarks vienen del frame sin espejar.
 */
export function SkeletonOverlay({ latest }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;

      const { clientWidth: w, clientHeight: h } = canvas;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      const ctx = canvas.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const result = latest.current;
      if (!result) return;

      for (const [i, hand] of result.landmarks.entries()) {
        const color = HAND_COLOR[i % HAND_COLOR.length];
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.moveTo(hand[a].x * w, hand[a].y * h);
          ctx.lineTo(hand[b].x * w, hand[b].y * h);
        }
        ctx.stroke();

        ctx.fillStyle = color;
        for (const p of hand) {
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [latest]);

  return <canvas ref={canvasRef} className="overlay" />;
}
