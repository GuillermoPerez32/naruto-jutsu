import { useEffect, useState } from "react";
import type { FsmOutput } from "../detect/fsm.ts";
import { SEAL_ES, type Jutsu, type SealId } from "../catalog/index.ts";

const sealIcon = (id: string) => new URL(`../assets/seals/${id}.webp`, import.meta.url).href;

interface Props {
  /** Getter, no valor: el FsmOutput cambia cada frame y no debe re-renderizar React. */
  get: () => FsmOutput | null;
  byId: ReadonlyMap<string, Jutsu>;
}

interface Snap {
  rev: number;
  seq: readonly SealId[];
  candidate: { cls: SealId; progress: number } | null;
  onTrack: readonly { id: string; remaining: number; next: SealId }[];
  pending: readonly string[] | null;
}

/**
 * HUD sobre la cámara: secuencia comprometida, sello candidato con radial de
 * progreso y "vas camino de…".
 *
 * Lee el estado por rAF y solo hace setState cuando cambia `rev` o el progreso
 * se mueve más de un 2%: el resto de frames no tocan React.
 */
export function DetectHud({ get, byId }: Props) {
  const [snap, setSnap] = useState<Snap | null>(null);

  useEffect(() => {
    let raf = 0;
    let lastRev = -1;
    let lastProgress = -1;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const out = get();
      if (!out) return;
      const progress = out.candidate?.progress ?? -1;
      if (out.rev === lastRev && Math.abs(progress - lastProgress) < 0.02) return;
      lastRev = out.rev;
      lastProgress = progress;
      setSnap({
        rev: out.rev,
        seq: [...out.seq],
        candidate: out.candidate ? { ...out.candidate } : null,
        onTrack: out.onTrackFor,
        pending: out.pending,
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [get]);

  if (!snap || (snap.seq.length === 0 && !snap.candidate && snap.onTrack.length === 0)) return null;

  const name = (id: string) => {
    const j = byId.get(id);
    return j ? (j.names.es ?? j.names.romaji) : id;
  };

  return (
    <div className="hud">
      <div className="hud__seals">
        {snap.seq.map((s, i) => (
          <img key={i} className="hud__seal" src={sealIcon(s)} alt={SEAL_ES[s]} title={SEAL_ES[s]} />
        ))}
        {snap.candidate && (
          <span
            className="hud__candidate"
            style={{
              background: `conic-gradient(var(--accent) ${snap.candidate.progress * 360}deg, #ffffff22 0)`,
            }}
          >
            <img src={sealIcon(snap.candidate.cls)} alt={SEAL_ES[snap.candidate.cls]} />
          </span>
        )}
      </div>

      {snap.pending && (
        <div className="hud__pending">¿{snap.pending.map(name).join(" / ")}? …esperando confirmación</div>
      )}

      {snap.seq.length > 0 && snap.onTrack.length > 0 && (
        <ul className="hud__ontrack">
          {snap.onTrack.slice(0, 3).map((t) => (
            <li key={t.id}>
              <span className="hud__jutsu">{name(t.id)}</span>
              <span className="hud__meta">
                — {t.remaining === 1 ? "falta" : "faltan"} {t.remaining}, sigue{" "}
                <img className="hud__next" src={sealIcon(t.next)} alt={SEAL_ES[t.next]} /> {SEAL_ES[t.next]}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
