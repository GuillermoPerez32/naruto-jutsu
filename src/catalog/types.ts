import type { SealId } from "./seals.ts";

/**
 * Naturalezas presentes en el catálogo. `null` no es un caso raro: 67 de los 216
 * jutsus detectables no declaran ninguna, así que es el grupo más grande.
 */
export type Nature =
  | "fire" | "water" | "earth" | "wind" | "lightning"
  | "yin" | "yang" | "yinyang"
  | "wood" | "crystal" | "lava" | "ice" | "explosion" | "dust"
  | "storm" | "boil" | "scorch" | "magnet" | "steel" | "swift" | "dark";

export type Rank = "E" | "D" | "C" | "B" | "A" | "S";

export interface Jutsu {
  /** Slug del título de Fandom. Coincide con el basename de la imagen. */
  id: string;
  names: {
    romaji: string;
    kanji: string;
    en: string;
    /** Sólo en las entradas curadas a mano; Fandom no trae español. */
    es?: string;
  };
  seals: readonly SealId[];
  /** null en 67 de 216 detectables. */
  nature: Nature | null;
  classifications: readonly string[];
  /** null en 174 de 216 detectables: inútil como filtro primario. */
  rank: Rank | null;
  classType: string | null;
  image?: string;
  description: string;
  users: readonly string[];
  /** false si la secuencia es demasiado corta para distinguirse (< 2 sellos). */
  detectable: boolean;
  /** URL de Fandom. Obligatorio: el texto es CC BY-SA y exige atribución. */
  source: string;
}
