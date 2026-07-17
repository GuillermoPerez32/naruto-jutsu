/** Los 12 sellos del zodiaco. Vocabulario canónico: manda esta lista. */
export const SEALS = [
  "bird",
  "boar",
  "dog",
  "dragon",
  "hare",
  "horse",
  "monkey",
  "ox",
  "ram",
  "rat",
  "snake",
  "tiger",
] as const;

export type SealId = (typeof SEALS)[number];
export type ClassId = SealId | "null";

/** Orden fijo de las clases del modelo. No reordenar sin invalidar el modelo. */
export const CLASSES: readonly ClassId[] = [...SEALS, "null"];

/**
 * Alias hacia el vocabulario canónico. Fandom y `HandSeals.webp` discrepan entre sí
 * y con nosotros: Fandom dice "Snake"/"Rabbit", la imagen rotula "Serpant"/"Hare".
 * Todo el mapeo vive aquí y en ningún otro sitio.
 */
const ALIASES: Record<string, SealId> = {
  serpent: "snake",
  serpant: "snake",
  rabbit: "hare",
};

const CANONICAL = new Set<string>(SEALS);

/** Normaliza un nombre de sello. Devuelve null si no es uno de los 12. */
export function normalizeSeal(raw: string): SealId | null {
  const k = raw.trim().toLowerCase();
  if (CANONICAL.has(k)) return k as SealId;
  return ALIASES[k] ?? null;
}

export const SEAL_ES: Record<SealId, string> = {
  bird: "Pájaro",
  boar: "Jabalí",
  dog: "Perro",
  dragon: "Dragón",
  hare: "Liebre",
  horse: "Caballo",
  monkey: "Mono",
  ox: "Buey",
  ram: "Carnero",
  rat: "Rata",
  snake: "Serpiente",
  tiger: "Tigre",
};
