import { useMemo, useState } from "react";
import type { Jutsu, Nature } from "../catalog/index.ts";
import { SEAL_ES } from "../catalog/index.ts";
import { useVirtualList } from "./useVirtualList.ts";

const NATURE_ES: Record<Nature, string> = {
  fire: "Fuego", water: "Agua", earth: "Tierra", wind: "Viento", lightning: "Rayo",
  yin: "Yin", yang: "Yang", yinyang: "Yin-Yang", wood: "Madera", crystal: "Cristal",
  lava: "Lava", ice: "Hielo", explosion: "Explosión", dust: "Polvo", storm: "Tormenta",
  boil: "Ebullición", scorch: "Calcinación", magnet: "Magnetismo", steel: "Acero",
  swift: "Veloz", dark: "Oscuridad",
};

const sealIcon = (id: string) => new URL(`../assets/seals/${id}.webp`, import.meta.url).href;
const jutsuImg = (file: string) => new URL(`../assets/jutsu/${file}`, import.meta.url).href;

/**
 * Normaliza para buscar: los nombres romanizados van llenos de macrones
 * ("Gōkakyū", "Chidori Senbon") y nadie los teclea. Sin esto, buscar "gokakyu"
 * no encuentra el jutsu más famoso del catálogo.
 */
const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

interface Props {
  all: readonly Jutsu[];
  /** Ids resaltados: lo que la FSM cree que estás haciendo. */
  highlighted?: readonly string[];
  /** Abre la guía de sellos sobre la cámara. `focus` es el sello pulsado, o -1. */
  onShowSeals: (jutsu: Jutsu, focus: number) => void;
}

export function JutsuList({ all, highlighted = [], onShowSeals }: Props) {
  const [query, setQuery] = useState("");
  const [nature, setNature] = useState<Nature | "all">("all");

  // El rango no se ofrece como filtro: 174 de 216 detectables no lo declaran,
  // así que filtrar por él escondería casi todo. Se muestra si existe y ya.
  const natures = useMemo(() => {
    const present = new Set(all.map((j) => j.nature).filter(Boolean) as Nature[]);
    return [...present].sort((a, b) => NATURE_ES[a].localeCompare(NATURE_ES[b]));
  }, [all]);

  const shown = useMemo(() => {
    const q = fold(query);
    const label = (j: Jutsu) => j.names.es ?? j.names.romaji;
    return all
      .filter((j) => {
        if (nature !== "all" && j.nature !== nature) return false;
        if (!q) return true;
        return (
          fold(j.names.romaji).includes(q) ||
          fold(j.names.en).includes(q) ||
          (j.names.es && fold(j.names.es).includes(q)) ||
          j.names.kanji.includes(query.trim()) ||
          j.users.some((u) => fold(u).includes(q))
        );
      })
      // Por el nombre que se ve, no por id: el id sale del título en inglés y
      // ordenar por él deja la lista en un orden aparentemente aleatorio.
      .sort((a, b) => label(a).localeCompare(label(b), "es"));
  }, [all, query, nature]);

  const hi = new Set(highlighted);
  // Mediana real medida en la app; van de 91 (2 sellos) a 136 (secuencia larga).
  const v = useVirtualList({ count: shown.length, estimate: 104 });

  return (
    <aside className="catalog">
      <div className="catalog__controls">
        <input
          className="catalog__search"
          type="search"
          placeholder="Buscar jutsu o usuario…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="catalog__filter"
          value={nature}
          onChange={(e) => setNature(e.target.value as Nature | "all")}
        >
          <option value="all">Todas las naturalezas</option>
          {natures.map((n) => (
            <option key={n} value={n}>{NATURE_ES[n]}</option>
          ))}
        </select>
        <div className="catalog__count">{shown.length} de {all.length}</div>
      </div>

      <div className="catalog__scroll" ref={v.scrollRef}>
        <div style={{ height: v.totalHeight, position: "relative" }}>
          <ul className="catalog__list" style={{ transform: `translateY(${v.offsetTop}px)` }}>
            {shown.slice(v.start, v.end).map((j, i) => (
              <li
                key={j.id}
                ref={v.measureRef(v.start + i)}
                className={`jutsu ${hi.has(j.id) ? "jutsu--hi" : ""}`}
              >
                {j.image ? (
                  <img className="jutsu__img" src={jutsuImg(j.image)} alt="" loading="lazy" />
                ) : (
                  <div className="jutsu__img jutsu__img--none" />
                )}
                <div className="jutsu__body">
                  <button className="jutsu__name" onClick={() => onShowSeals(j, -1)}>
                    {j.names.es ?? j.names.romaji}
                  </button>
                  <div className="jutsu__meta">
                    {j.nature && <span className={`chip chip--${j.nature}`}>{NATURE_ES[j.nature]}</span>}
                    {j.rank && <span className="chip">{j.rank}</span>}
                    {!j.detectable && (
                      <span className="chip chip--off" title="Secuencia demasiado corta para distinguirla">
                        no detectable
                      </span>
                    )}
                  </div>
                  <div className="jutsu__seals">
                    {j.seals.map((s, k) => (
                      <button
                        key={k}
                        className="jutsu__seal"
                        onClick={() => onShowSeals(j, k)}
                        title={`${SEAL_ES[s]} — ver la secuencia en grande`}
                      >
                        <img src={sealIcon(s)} alt={SEAL_ES[s]} />
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <footer className="catalog__attrib">
        Datos e imágenes de{" "}
        <a href="https://naruto.fandom.com" target="_blank" rel="noreferrer">naruto.fandom.com</a>,
        texto bajo{" "}
        <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noreferrer">CC BY-SA 3.0</a>.
      </footer>
    </aside>
  );
}
