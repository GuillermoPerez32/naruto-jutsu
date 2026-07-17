/**
 * Extrae el catálogo de jutsus de naruto.fandom.com. One-shot: se ejecuta a mano
 * y su salida se commitea. NO corre dentro de la app.
 *
 *   node scripts/scrape-fandom.mjs [--no-images]
 *
 * Genera:
 *   src/catalog/jutsu.data.json   el catálogo
 *   src/assets/jutsu/*.webp       las miniaturas
 *   scripts/fandom/rejects.txt    informe de rechazos (leerlo, no ignorarlo)
 *
 * El texto de Fandom es CC BY-SA 3.0 y exige atribución: cada entrada guarda su
 * `source`. Las imágenes son screenshots del anime bajo fair use (copyright de
 * Shueisha/Pierrot) — revisar antes de distribuir públicamente.
 */

import { writeFile, mkdir } from "node:fs/promises";
import { parsePage, MAX_SEQ_LEN } from "./fandom/parse.mjs";

const API = "https://naruto.fandom.com/api.php";
const UA = "naruto-jutsu/0.1 (proyecto personal; contacto vía github)";
const OUT_DATA = new URL("../src/catalog/jutsu.data.json", import.meta.url);
const OUT_IMGS = new URL("../src/assets/jutsu/", import.meta.url);
const OUT_REJECTS = new URL("./fandom/rejects.txt", import.meta.url);

/** Mínimo de sellos para que un jutsu sea detectable.
 *  Con 1 sello hay 150 jutsus y hacer Tigre dispararía todos a la vez. */
const MIN_DETECTABLE_SEALS = 2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(params) {
  const url = `${API}?${new URLSearchParams({ ...params, format: "json" })}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      await sleep(500 * 2 ** attempt);
      continue;
    }
    throw new Error(`${res.status} ${res.statusText} en ${url}`);
  }
  throw new Error(`agotados los reintentos en ${url}`);
}

/** Todos los títulos de Category:Jutsu. Lotes de 500. */
async function fetchTitles() {
  const titles = [];
  let cont = {};
  for (;;) {
    const d = await api({
      action: "query",
      list: "categorymembers",
      cmtitle: "Category:Jutsu",
      cmlimit: "500",
      cmnamespace: "0",
      ...cont,
    });
    titles.push(...d.query.categorymembers.map((m) => m.title));
    if (!d.continue) break;
    cont = d.continue;
  }
  return titles;
}

/**
 * Wikitext de cada título. En lotes de 50: la API limita `prop=revisions` con
 * contenido a 50 páginas y con más devuelve menos SIN avisar, cortando el crawl.
 */
async function fetchWikitext(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const d = await api({
      action: "query",
      titles: titles.slice(i, i + 50).join("|"),
      prop: "revisions",
      rvprop: "content",
      rvslots: "main",
    });
    for (const p of Object.values(d.query.pages)) {
      const wt = p.revisions?.[0]?.slots?.main?.["*"];
      if (wt) out.set(p.title, wt);
    }
    process.stdout.write(`\r  wikitext ${Math.min(i + 50, titles.length)}/${titles.length}`);
    await sleep(100);
  }
  process.stdout.write("\n");
  return out;
}

/** Resuelve `File:X.png` a una miniatura WebP de 320px (21 KB vs 134 KB del original). */
async function fetchImageUrls(files) {
  const urls = new Map();
  const list = [...files];
  for (let i = 0; i < list.length; i += 50) {
    const d = await api({
      action: "query",
      titles: list.slice(i, i + 50).map((f) => `File:${f}`).join("|"),
      prop: "imageinfo",
      iiprop: "url",
    });
    for (const p of Object.values(d.query.pages)) {
      const url = p.imageinfo?.[0]?.url;
      if (!url) continue;
      const [base, query] = url.split("?");
      const cb = new URLSearchParams(query).get("cb");
      urls.set(
        p.title.replace(/^File:/, ""),
        `${base}/scale-to-width-down/320?${cb ? `cb=${cb}&` : ""}format=webp`,
      );
    }
    process.stdout.write(`\r  urls ${Math.min(i + 50, list.length)}/${list.length}`);
    await sleep(100);
  }
  process.stdout.write("\n");
  return urls;
}

async function downloadImages(jutsu, urls) {
  await mkdir(OUT_IMGS, { recursive: true });
  let ok = 0;
  let failed = 0;
  for (const [i, j] of jutsu.entries()) {
    const url = j.imageFile && urls.get(j.imageFile);
    if (!url) {
      j.image = undefined;
      continue;
    }
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (!res.ok) throw new Error(`${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(new URL(`${j.id}.webp`, OUT_IMGS), buf);
      j.image = `${j.id}.webp`;
      ok++;
    } catch (e) {
      j.image = undefined;
      failed++;
    }
    process.stdout.write(`\r  imágenes ${i + 1}/${jutsu.length} (ok ${ok}, fallidas ${failed})`);
    await sleep(60);
  }
  process.stdout.write("\n");
  return { ok, failed };
}

async function main() {
  const withImages = !process.argv.includes("--no-images");

  console.log("· títulos de Category:Jutsu…");
  const titles = await fetchTitles();
  console.log(`  ${titles.length} títulos`);

  console.log("· wikitext…");
  const wts = await fetchWikitext(titles);
  console.log(`  ${wts.size} páginas`);

  console.log("· parseando…");
  const jutsu = [];
  const rejects = [];
  for (const [title, wt] of wts) {
    const r = parsePage(title, wt);
    if (r.reject) rejects.push(`${r.reject}\t${title}`);
    else jutsu.push(r.jutsu);
  }

  // Los ids salen del título, así que una colisión significa dos páginas con el
  // mismo nombre normalizado. Es un fallo de datos, no algo a resolver en silencio.
  const seen = new Map();
  for (const j of jutsu) {
    if (seen.has(j.id)) throw new Error(`id duplicado "${j.id}": ${seen.get(j.id)} y ${j.names.romaji}`);
    seen.set(j.id, j.names.romaji);
  }

  for (const j of jutsu) j.detectable = j.seals.length >= MIN_DETECTABLE_SEALS;

  const detectable = jutsu.filter((j) => j.detectable);
  console.log(`  ${jutsu.length} con sellos del zodiaco`);
  console.log(`  ${detectable.length} detectables (>=${MIN_DETECTABLE_SEALS} sellos)`);
  console.log(`  ${rejects.length} rechazados`);

  if (withImages) {
    console.log("· urls de imágenes…");
    const urls = await fetchImageUrls(new Set(jutsu.map((j) => j.imageFile).filter(Boolean)));
    console.log("· descargando…");
    const { ok, failed } = await downloadImages(jutsu, urls);
    console.log(`  ${ok} descargadas, ${failed} fallidas`);
  }

  for (const j of jutsu) delete j.imageFile;
  jutsu.sort((a, b) => a.id.localeCompare(b.id));

  await writeFile(OUT_DATA, JSON.stringify(jutsu, null, 1));
  await writeFile(
    OUT_REJECTS,
    [
      `# Páginas de Category:Jutsu descartadas (${rejects.length} de ${wts.size}).`,
      "# Regenerar con: node scripts/scrape-fandom.mjs",
      "",
      ...rejects.sort(),
    ].join("\n"),
  );

  const longest = jutsu.reduce((a, b) => (a.seals.length >= b.seals.length ? a : b));
  console.log(`\n· secuencia más larga: ${longest.seals.length} (${longest.names.romaji})`);
  if (longest.seals.length > MAX_SEQ_LEN) {
    console.warn(`  ¡supera MAX_SEQ_LEN=${MAX_SEQ_LEN}!`);
  }
  console.log(`· escrito ${OUT_DATA.pathname}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
