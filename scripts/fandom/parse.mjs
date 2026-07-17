/**
 * Parser del wikitext de `Infobox/Jutsu` de naruto.fandom.com.
 *
 * Separado del crawler para poder testearlo sobre los casos sucios reales sin
 * tocar la red. Todo lo que hay aquí responde a basura observada en los datos,
 * no a defensividad especulativa.
 */

// Node 26 importa TypeScript de forma nativa, así que el vocabulario de sellos
// tiene una sola definición y la comparten la app y este script.
import { normalizeSeal } from "../../src/catalog/seals.ts";

/** Longitud máxima admitida. La más larga que sobrevive al filtro son 30 sellos. */
export const MAX_SEQ_LEN = 32;

/**
 * Extrae un campo de primer nivel del infobox.
 * Los valores pueden ocupar varias líneas, así que se corta en la siguiente
 * línea que empiece por `|` (otro campo) o `}}` (fin del infobox).
 */
export function field(wikitext, name) {
  const re = new RegExp(`^\\|\\s*${name}\\s*=\\s*([\\s\\S]*?)(?=^\\||^\\}\\})`, "m");
  const m = re.exec(wikitext);
  if (!m) return null;
  const v = m[1].trim();
  return v === "" ? null : v;
}

/** Quita refs, cursivas, enlaces y comentarios. El orden importa. */
export function clean(s) {
  return s
    .replace(/<ref[^>]*\/>/g, "")
    .replace(/<ref[\s\S]*?<\/ref>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/''+/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/<br\s*\/?>/gi, ", ")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/**
 * Parsea el campo `hand signs`.
 *
 * Devuelve `{ seals }` si toda la secuencia son sellos del zodiaco, o
 * `{ reject }` con el motivo. Rechazar es lo correcto: un jutsu con
 * "technique specific seal" o "dog or ram" no es detectable por definición.
 */
export function parseSeals(raw) {
  if (!raw) return { reject: "sin campo" };

  // Las refs se quitan ANTES de partir: vienen incrustadas dentro del valor,
  // p.ej. `Monkey''Naruto'' episode 134 or Monkey`.
  let s = clean(raw);
  if (!s || /^none$/i.test(s)) return { reject: "none" };

  // Separadores mixtos: coma en la mayoría, flecha en 9 entradas.
  const parts = s
    .split(/[,→]|&rarr;|->/)
    .map((p) => p.replace(/~.*$/, "").trim()) // sufijos de medio: `Tiger~anime`
    .filter(Boolean);

  if (parts.length === 0) return { reject: "vacío" };
  if (parts.length > MAX_SEQ_LEN) return { reject: `demasiado largo (${parts.length})` };

  const seals = [];
  for (const p of parts) {
    // `dog or ram` / `tiger or technique specific seal`: la fuente misma no sabe
    // cuál es. No hay respuesta correcta que elegir, así que fuera.
    if (/\bor\b/i.test(p)) return { reject: `alternativa ambigua: "${p}"` };
    const seal = normalizeSeal(p);
    if (!seal) return { reject: `no-zodiaco: "${p}"` };
    seals.push(seal);
  }
  return { seals };
}

/** Parte una lista separada por comas, quitando sufijos de medio. */
export function parseList(raw) {
  if (!raw) return [];
  return clean(raw)
    .split(",")
    .map((p) => p.replace(/~.*$/, "").trim())
    .filter(Boolean);
}

/**
 * El campo `image` es `Archivo.png; leyenda` y puede traer varias entradas
 * en líneas distintas. Nos quedamos con el primer archivo.
 */
export function parseImage(raw) {
  if (!raw) return null;
  const first = clean(raw).split("\n")[0];
  const name = first.split(";")[0].trim();
  return name || null;
}

const RANKS = new Set(["E", "D", "C", "B", "A", "S"]);

export function parseRank(raw) {
  if (!raw) return null;
  const r = clean(raw).toUpperCase().replace(/[-–—]RANK$/, "").trim();
  return RANKS.has(r) ? r : null;
}

/** Naturaleza: `Fire Release` → `fire`. Devuelve null si no hay o no se reconoce. */
const NATURES = {
  "fire release": "fire",
  "water release": "water",
  "earth release": "earth",
  "wind release": "wind",
  "lightning release": "lightning",
  "yin release": "yin",
  "yang release": "yang",
  "yin–yang release": "yinyang",
  "yin-yang release": "yinyang",
  "wood release": "wood",
  "crystal release": "crystal",
  "lava release": "lava",
  "ice release": "ice",
  "explosion release": "explosion",
  "dust release": "dust",
  "storm release": "storm",
  "boil release": "boil",
  "scorch release": "scorch",
  "magnet release": "magnet",
  "steel release": "steel",
  "swift release": "swift",
  "dark release": "dark",
};

export function parseNature(raw) {
  for (const t of parseList(raw)) {
    const n = NATURES[t.toLowerCase()];
    if (n) return n;
  }
  return null;
}

/** `Fire Release: Great Fireball Technique` → `fire-release-great-fireball-technique` */
export function slugify(title) {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Primer párrafo de prosa tras el infobox, como descripción. */
export function parseDescription(wikitext) {
  const afterInfobox = wikitext.replace(/^\{\{Infobox\/Jutsu[\s\S]*?^\}\}/m, "");
  for (const line of afterInfobox.split("\n")) {
    const t = clean(line);
    if (t.length > 40 && !t.startsWith("{{") && !t.startsWith("|") && !t.startsWith("=")) {
      return t;
    }
  }
  return "";
}

/**
 * Parsea una página completa. Devuelve `{ jutsu }` o `{ reject }`.
 * `detectable` se decide aguas arriba, en el catálogo, no aquí.
 */
export function parsePage(title, wikitext) {
  if (!/\{\{Infobox\/Jutsu/i.test(wikitext)) return { reject: "sin infobox de jutsu" };

  const rawSeals = field(wikitext, "hand signs");
  const sealResult = parseSeals(rawSeals);
  if (sealResult.reject) return { reject: sealResult.reject };

  const romaji = field(wikitext, "romaji");
  const en = field(wikitext, "literal english") ?? field(wikitext, "english tv");

  return {
    jutsu: {
      id: slugify(title),
      names: {
        romaji: romaji ? clean(romaji) : title,
        kanji: field(wikitext, "kanji") ? clean(field(wikitext, "kanji")) : "",
        en: en ? clean(en).split(",")[0].trim() : title,
      },
      seals: sealResult.seals,
      nature: parseNature(field(wikitext, "jutsu type")),
      classifications: parseList(field(wikitext, "jutsu classification")),
      rank: parseRank(field(wikitext, "jutsu rank")),
      classType: field(wikitext, "jutsu class type")
        ? parseList(field(wikitext, "jutsu class type"))[0] ?? null
        : null,
      imageFile: parseImage(field(wikitext, "image")),
      description: parseDescription(wikitext),
      users: parseList(field(wikitext, "users")),
      source: `https://naruto.fandom.com/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
    },
  };
}
