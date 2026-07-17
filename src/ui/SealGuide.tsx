import { useEffect } from "react";
import { SEAL_ES, type Jutsu, type SealId } from "../catalog/index.ts";

const sealIcon = (id: string) => new URL(`../assets/seals/${id}.webp`, import.meta.url).href;

export interface GuideTarget {
  jutsu: Jutsu;
  /** Índice dentro de la secuencia que se resalta, o -1 para no resaltar ninguno. */
  focus: number;
}

interface Props {
  target: GuideTarget | null;
  onClose: () => void;
}

/**
 * Guía de sellos superpuesta a la cámara: muestra la secuencia del jutsu en
 * grande para poder imitarla mientras te ves en el vídeo.
 */
export function SealGuide({ target, onClose }: Props) {
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, onClose]);

  if (!target) return null;
  const { jutsu, focus } = target;

  return (
    <div className="guide" onClick={onClose}>
      <div className="guide__panel" onClick={(e) => e.stopPropagation()}>
        <header className="guide__head">
          <div>
            <div className="guide__title">{jutsu.names.es ?? jutsu.names.romaji}</div>
            {jutsu.names.kanji && <div className="guide__kanji">{jutsu.names.kanji}</div>}
          </div>
          <button className="guide__close" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>

        <ol className="guide__seals">
          {jutsu.seals.map((s: SealId, i) => (
            <li key={i} className={`guide__seal ${i === focus ? "guide__seal--focus" : ""}`}>
              <span className="guide__step">{i + 1}</span>
              <img src={sealIcon(s)} alt={SEAL_ES[s]} />
              <span className="guide__label">{SEAL_ES[s]}</span>
            </li>
          ))}
        </ol>

        {!jutsu.detectable && (
          <p className="guide__note">
            Secuencia demasiado corta para distinguirla del resto: no se detecta.
          </p>
        )}
      </div>
    </div>
  );
}
