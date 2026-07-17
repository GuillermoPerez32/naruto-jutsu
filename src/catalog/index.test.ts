import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIndex, type Jutsu } from "./index.ts";
import data from "./jutsu.data.json" with { type: "json" };

function j(id: string, seals: string[], extra: Partial<Jutsu> = {}): Jutsu {
  return {
    id,
    names: { romaji: id, kanji: "", en: id },
    seals: seals as Jutsu["seals"],
    nature: null,
    classifications: [],
    rank: null,
    classType: null,
    description: "",
    users: [],
    detectable: seals.length >= 2,
    source: "",
    ...extra,
  };
}

test("walk encuentra prefijos y rechaza lo que no lo es", () => {
  const ix = buildIndex([j("a", ["snake", "ram", "tiger"])]);
  assert.ok(ix.walk(["snake"]));
  assert.ok(ix.walk(["snake", "ram"]));
  assert.equal(ix.walk(["snake", "tiger"]), null);
  assert.equal(ix.walk(["tiger"]), null);
  assert.ok(ix.walk([]), "la secuencia vacía siempre es válida");
});

test("colisión de secuencia: terminal guarda ambos", () => {
  const ix = buildIndex([
    j("clone", ["ram", "snake", "tiger"]),
    j("black-rain", ["ram", "snake", "tiger"]),
  ]);
  const n = ix.walk(["ram", "snake", "tiger"])!;
  assert.deepEqual(n.terminal.sort(), ["black-rain", "clone"]);
});

test("un jutsu que es prefijo propio de otro se marca como ambiguo", () => {
  const ix = buildIndex([
    j("corto", ["ox", "ram"]),
    j("largo", ["ox", "ram", "tiger"]),
  ]);
  assert.deepEqual([...ix.ambiguousPrefixes], ["corto"]);
  const n = ix.walk(["ox", "ram"])!;
  assert.deepEqual(n.terminal, ["corto"]);
  assert.equal(n.children.size, 1, "y además continúa");
});

test("longestValidSuffix recupera de un sello espurio al principio", () => {
  const ix = buildIndex([j("a", ["snake", "ram", "tiger"])]);
  // El usuario hizo Buey de más antes de empezar.
  assert.deepEqual(ix.longestValidSuffix(["ox", "snake", "ram"]), ["snake", "ram"]);
});

test("longestValidSuffix devuelve [] si no hay nada rescatable", () => {
  const ix = buildIndex([j("a", ["snake", "ram"])]);
  assert.deepEqual(ix.longestValidSuffix(["ox", "dog"]), []);
});

test("onTrackFor excluye los ya completos y da el siguiente sello", () => {
  const ix = buildIndex([
    j("corto", ["ox", "ram"]),
    j("largo", ["ox", "ram", "tiger"]),
  ]);
  const t = ix.onTrackFor(["ox", "ram"]);
  assert.deepEqual(t.map((x) => x.jutsu.id), ["largo"]);
  assert.equal(t[0].next, "tiger");
  assert.equal(t[0].remaining, 1);
});

test("los no detectables no entran al trie", () => {
  const ix = buildIndex([j("uno", ["tiger"])]);
  assert.equal(ix.walk(["tiger"]), null);
  assert.ok(ix.byId.has("uno"), "pero siguen en el catálogo para la lista");
});

test("rechaza datos malos en build", () => {
  assert.throws(() => buildIndex([j("MAYUS", ["ox", "ram"])]), /id inválido/);
  assert.throws(() => buildIndex([j("a", ["ox", "ram"]), j("a", ["dog", "rat"])]), /duplicado/);
  assert.throws(() => buildIndex([j("a", ["ox", "gato"])]), /sello desconocido/);
  assert.throws(() => buildIndex([j("a", Array(33).fill("tiger"))]), /MAX_SEQ_LEN/);
});

// --- contra el catálogo real ---

test("el catálogo real construye y cuadra con lo medido", () => {
  const all = data as unknown as Jutsu[];
  const ix = buildIndex(all);
  const detectable = all.filter((x) => x.detectable);

  assert.equal(all.length, 366, "jutsus con sellos del zodiaco");
  assert.equal(detectable.length, 216, "detectables (>=2 sellos)");

  const seqs = new Set(detectable.map((x) => x.seals.join(",")));
  assert.equal(seqs.size, 197, "secuencias únicas");

  // 19 secuencias son prefijo de otra, pero como algunas colisionan, son 26
  // jutsus los afectados. Cada uno cuesta T_CONFIRM_MS de latencia.
  const ambSeqs = new Set(ix.ambiguousPrefixes.map((id) => ix.byId.get(id)!.seals.join(",")));
  assert.equal(ambSeqs.size, 19, "secuencias que son prefijo propio de otra");
  assert.equal(ix.ambiguousPrefixes.length, 26, "jutsus afectados");

  assert.ok(all.every((x) => x.source.startsWith("https://naruto.fandom.com/")), "atribución CC BY-SA");
});

test("Katon: Gōkakyū no Jutsu está y tiene sus 6 sellos", () => {
  const ix = buildIndex(data as unknown as Jutsu[]);
  const g = ix.byId.get("fire-release-great-fireball-technique")!;
  assert.ok(g, "la entrada existe");
  assert.deepEqual([...g.seals], ["snake", "ram", "monkey", "boar", "horse", "tiger"]);
  assert.equal(g.nature, "fire");
  assert.equal(g.rank, "C");
});

test("la secuencia de Gōkakyū devuelve DOS jutsus, no uno", () => {
  // Katon: Gōkakyū y Katon: Gamayu Endan comparten los 6 sellos y ambos son de
  // fuego, así que ni el efecto especial los distingue: la UI tiene que mostrar
  // los dos. Es el caso que justifica que `terminal` sea un array.
  const ix = buildIndex(data as unknown as Jutsu[]);
  const n = ix.walk(["snake", "ram", "monkey", "boar", "horse", "tiger"])!;
  assert.deepEqual(n.terminal.sort(), [
    "fire-release-great-fireball-technique",
    "fire-release-toad-oil-flame-bullet",
  ]);
});

test("la peor colisión del catálogo tiene cuatro jutsus", () => {
  const ix = buildIndex(data as unknown as Jutsu[]);
  const n = ix.walk(["boar", "dog", "bird", "monkey", "ram"])!;
  assert.equal(n.terminal.length, 4);
  assert.ok(n.terminal.includes("summoning-technique"));
});
