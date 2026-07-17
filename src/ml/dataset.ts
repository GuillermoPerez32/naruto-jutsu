import type { HandPair } from "../vision/landmarker.ts";
import type { ClassId } from "../catalog/seals.ts";

/**
 * Una muestra grabada.
 *
 * Guarda LANDMARKS CRUDOS, nunca el vector de features, y ésta es la decisión más
 * importante del módulo: si se persistiera el vector de 209, cualquier cambio en
 * el featurizado invalidaría todo el dataset grabado a mano y habría que volver a
 * grabarlo. Re-featurizar 3.600 muestras crudas cuesta ~50 ms.
 */
export interface SampleRecord {
  cls: ClassId;
  t: number;
  /** videoWidth / videoHeight en el momento de la captura. */
  aspect: number;
  /** 63 números (21 puntos × x,y,z) por mano. */
  imgL: number[];
  imgR: number[];
  wrlL: number[];
  wrlR: number[];
}

const round = (v: number, dp: number) => {
  const k = 10 ** dp;
  return Math.round(v * k) / k;
};

/** Aplana 21 landmarks a 63 números, redondeando para no inflar el NDJSON. */
function flatten(lm: { x: number; y: number; z: number }[], dp: number): number[] {
  const out: number[] = [];
  for (const p of lm) out.push(round(p.x, dp), round(p.y, dp), round(p.z, dp));
  return out;
}

export function toRecord(cls: ClassId, pair: HandPair, aspect: number, t = Date.now()): SampleRecord {
  return {
    cls,
    t,
    aspect,
    // Imagen a 4 decimales (normalizada), world a 5 (metros): por debajo del ruido
    // del propio modelo, y mantiene el fichero en ~6 MB para 3.600 muestras.
    imgL: flatten(pair.L.image, 4),
    imgR: flatten(pair.R.image, 4),
    wrlL: flatten(pair.L.world, 5),
    wrlR: flatten(pair.R.world, 5),
  };
}

export const serialize = (rows: readonly SampleRecord[]): string =>
  rows.map((r) => JSON.stringify(r)).join("\n");

/** Parsea NDJSON, saltando líneas corruptas en vez de perder el dataset entero. */
export function parse(text: string): { rows: SampleRecord[]; skipped: number } {
  const rows: SampleRecord[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as SampleRecord;
      if (r.imgL?.length === 63 && r.imgR?.length === 63 && r.wrlL?.length === 63 && r.wrlR?.length === 63) {
        rows.push(r);
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
  }
  return { rows, skipped };
}

export const countByClass = (rows: readonly SampleRecord[]): Map<ClassId, number> => {
  const m = new Map<ClassId, number>();
  for (const r of rows) m.set(r.cls, (m.get(r.cls) ?? 0) + 1);
  return m;
};
