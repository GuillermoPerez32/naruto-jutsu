/**
 * Recorta HandSeals.webp (488x383, rejilla 4x3) en los 12 iconos de sellos.
 * One-shot: se ejecuta a mano y su salida se commitea.
 *
 *   node scripts/slice-seals.mjs [--debug]
 *
 * Los rótulos de la imagen no son el vocabulario canónico ("Serpant" -> snake,
 * "Hare" -> hare): el mapeo vive en src/catalog/seals.ts y aquí sólo se usa el
 * orden de la rejilla.
 */

import sharp from "sharp";
import { mkdir } from "node:fs/promises";

const SRC = new URL("../HandSeals.webp", import.meta.url);
const OUT = new URL("../src/assets/seals/", import.meta.url);

const COLS = 4;
const ROWS = 3;

/** Orden de lectura de la rejilla, ya en vocabulario canónico. */
const GRID = [
  "bird", "boar", "dog", "dragon",
  "hare", "horse", "monkey", "ox",
  "ram", "rat", "snake", "tiger",
];

/** Margen que se come el borde negro de cada celda y el rótulo de texto. */
const INSET = 3;

async function main() {
  const debug = process.argv.includes("--debug");
  const img = sharp(SRC.pathname);
  const { width, height } = await img.metadata();
  console.log(`origen: ${width}x${height}`);

  const cellW = width / COLS;
  const cellH = height / ROWS;
  await mkdir(OUT, { recursive: true });

  for (const [i, id] of GRID.entries()) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const left = Math.round(col * cellW) + INSET;
    const top = Math.round(row * cellH) + INSET;
    const w = Math.round(cellW) - INSET * 2;
    const h = Math.round(cellH) - INSET * 2;

    const out = new URL(`${id}.webp`, OUT);
    const info = await sharp(SRC.pathname)
      .extract({ left, top, width: w, height: h })
      .webp({ quality: 90 })
      .toFile(out.pathname);

    if (debug) console.log(`  ${id.padEnd(7)} ${left},${top} ${w}x${h} -> ${info.size}B`);
  }
  console.log(`${GRID.length} sellos en ${OUT.pathname}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
