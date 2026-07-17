import { SEALS, type SealId } from "./seals.ts";
import type { Jutsu } from "./types.ts";

export * from "./seals.ts";
export * from "./types.ts";

/**
 * La secuencia detectable más larga del catálogo es de 30 sellos
 * (Kekkaimon Gofūjutsu: Hachimon Heijō). Suiton: Suiryūdan tiene 44 pero incluye
 * "Yang Water", que no es del zodiaco, así que queda fuera por otro motivo.
 */
export const MAX_SEQ_LEN = 32;

export interface TrieNode {
  depth: number;
  children: Map<SealId, TrieNode>;
  /**
   * Ids de los jutsus cuya secuencia completa termina aquí.
   * Array, no `string | null`: hay 19 colisiones reales en el catálogo
   * (`ram→snake→tiger` es a la vez Clone Technique y Water Release: Black Rain).
   * Tiparlo singular las perdería en silencio.
   */
  terminal: string[];
  /** Todos los ids del subárbol, precomputados y preordenados en el build. */
  reachable: string[];
}

export interface OnTrack {
  jutsu: Jutsu;
  remaining: number;
  next: SealId;
}

export interface JutsuIndex {
  root: TrieNode;
  byId: ReadonlyMap<string, Jutsu>;
  /** Camina el trie. null si `seq` no es prefijo de ningún jutsu. O(seq.length). */
  walk(seq: readonly SealId[]): TrieNode | null;
  /** Sufijo válido más largo de `seq`. [] si ninguno. O(n²) con n ≤ 32. */
  longestValidSuffix(seq: readonly SealId[]): SealId[];
  /** Qué jutsus siguen alcanzables desde `seq`. */
  onTrackFor(seq: readonly SealId[]): OnTrack[];
  /** Jutsus que son prefijo propio de otro: cada uno cuesta latencia de confirmación. */
  ambiguousPrefixes: readonly string[];
}

function node(depth: number): TrieNode {
  return { depth, children: new Map(), terminal: [], reachable: [] };
}

const RANK_ORDER: Record<string, number> = { S: 6, A: 5, B: 4, C: 3, D: 2, E: 1 };

/**
 * Construye el índice. Lanza ante datos malos: es preferible fallar en el build
 * que descubrirlo a 30fps.
 */
export function buildIndex(all: readonly Jutsu[]): JutsuIndex {
  const byId = new Map<string, Jutsu>();
  const valid = new Set<string>(SEALS);

  for (const j of all) {
    if (!/^[a-z0-9-]+$/.test(j.id)) throw new Error(`id inválido: "${j.id}"`);
    if (byId.has(j.id)) throw new Error(`id duplicado: "${j.id}"`);
    byId.set(j.id, j);
    for (const s of j.seals) {
      if (!valid.has(s)) throw new Error(`${j.id}: sello desconocido "${s}"`);
    }
    if (j.seals.length > MAX_SEQ_LEN) {
      throw new Error(`${j.id}: ${j.seals.length} sellos supera MAX_SEQ_LEN=${MAX_SEQ_LEN}`);
    }
  }

  const root = node(0);
  for (const j of all) {
    if (!j.detectable) continue;
    let cur = root;
    for (const s of j.seals) {
      let next = cur.children.get(s);
      if (!next) {
        next = node(cur.depth + 1);
        cur.children.set(s, next);
      }
      cur = next;
    }
    cur.terminal.push(j.id);
  }

  // `reachable` bottom-up, ordenado una vez aquí para que el render no ordene nunca.
  const ambiguous: string[] = [];
  (function fill(n: TrieNode): string[] {
    const acc = [...n.terminal];
    for (const child of n.children.values()) acc.push(...fill(child));
    acc.sort((a, b) => {
      const ja = byId.get(a)!;
      const jb = byId.get(b)!;
      return (
        ja.seals.length - jb.seals.length ||
        (RANK_ORDER[jb.rank ?? ""] ?? 0) - (RANK_ORDER[ja.rank ?? ""] ?? 0) ||
        ja.names.romaji.localeCompare(jb.names.romaji)
      );
    });
    n.reachable = acc;
    // Terminal con hijos = este jutsu es prefijo propio de otro más largo.
    if (n.terminal.length > 0 && n.children.size > 0) ambiguous.push(...n.terminal);
    return acc;
  })(root);

  function walk(seq: readonly SealId[]): TrieNode | null {
    let cur: TrieNode | undefined = root;
    for (const s of seq) {
      cur = cur.children.get(s);
      if (!cur) return null;
    }
    return cur;
  }

  return {
    root,
    byId,
    walk,
    longestValidSuffix(seq) {
      // Del sufijo más largo al más corto; el vacío siempre es válido.
      for (let i = 1; i <= seq.length; i++) {
        const suffix = seq.slice(i);
        if (walk(suffix)) return [...suffix];
      }
      return [];
    },
    onTrackFor(seq) {
      const n = walk(seq);
      if (!n) return [];
      const out: OnTrack[] = [];
      for (const id of n.reachable) {
        const j = byId.get(id)!;
        // Los ya completados en este punto no son "camino de", son resultado.
        if (j.seals.length <= seq.length) continue;
        out.push({ jutsu: j, remaining: j.seals.length - seq.length, next: j.seals[seq.length] });
      }
      return out;
    },
    ambiguousPrefixes: ambiguous,
  };
}
