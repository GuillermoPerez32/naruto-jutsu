import { test } from "node:test";
import assert from "node:assert/strict";
import { SealFsm, FSM, NULL_IDX } from "./fsm.ts";
import { buildIndex, CLASSES, type Jutsu, type SealId } from "../catalog/index.ts";
import data from "../catalog/jutsu.data.json" with { type: "json" };

function j(id: string, seals: SealId[]): Jutsu {
  return {
    id,
    names: { romaji: id, kanji: "", en: id },
    seals,
    nature: null,
    classifications: [],
    rank: null,
    classType: null,
    description: "",
    users: [],
    detectable: true,
    source: "",
  };
}

function mkProbs(cls: SealId | "null", conf = 0.97): Float32Array {
  const p = new Float32Array(CLASSES.length);
  const idx = cls === "null" ? NULL_IDX : CLASSES.indexOf(cls);
  const rest = (1 - conf) / (CLASSES.length - 1);
  p.fill(rest);
  p[idx] = conf;
  return p;
}

/** Alimenta `cls` durante `ms` a 30fps y devuelve todos los ids disparados. */
function feed(fsm: SealFsm, cls: SealId | "null", ms: number): string[] {
  const fired: string[] = [];
  for (let t = 0; t < ms; t += 33) {
    const out = fsm.update(mkProbs(cls), 33);
    if (out.fired) fired.push(...out.fired);
  }
  return fired;
}

const last = (fsm: SealFsm) => fsm.update(mkProbs("null", 0.99), 1);

// Tiempos generosos: el EMA (τ=80ms) tarda ~100ms en cruzar T_ACCEPT desde cero,
// y el hold son 220/320ms más.
const HOLD = 700;
const GAP_NULL = 400;

test("sujetar un sello 3 segundos produce exactamente UN commit", () => {
  const ix = buildIndex([j("a", ["tiger", "ox"])]);
  const fsm = new SealFsm(ix);
  const fired = feed(fsm, "tiger", 3000);
  assert.deepEqual(fired, [], "prefijo incompleto: nada disparado");
  assert.deepEqual([...last(fsm).seq], ["tiger"], "un solo tiger, aunque pasaran 3s");
});

test("un frame de flicker no compromete la clase espuria", () => {
  const ix = buildIndex([j("a", ["tiger", "ox"]), j("b", ["dog", "ram"])]);
  const fsm = new SealFsm(ix);
  // tiger sostenido con un frame suelto de dog cada ~500ms
  for (let t = 0; t < 2000; t += 33) {
    fsm.update(mkProbs(t % 500 < 33 ? "dog" : "tiger"), 33);
  }
  assert.deepEqual([...last(fsm).seq], ["tiger"]);
});

test("repetir un sello exige romper y rehacer: [tiger, null, tiger] da dos", () => {
  const ix = buildIndex([j("doble", ["tiger", "tiger"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "tiger", HOLD);
  assert.deepEqual([...last(fsm).seq], ["tiger"]);
  feed(fsm, "null", GAP_NULL); // release 120 + null≥80 + rearm 150
  const fired = feed(fsm, "tiger", 900); // hold reforzado: 320ms
  assert.deepEqual(fired, ["doble"]);
});

test("sin pasar por null NO hay repetición aunque flickee otra clase", () => {
  const ix = buildIndex([j("doble", ["tiger", "tiger"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "tiger", HOLD);
  // El clasificador flickea a dog un rato (sin null real) y vuelve a tiger:
  // las manos nunca se abrieron ⇒ no debe contar como repetición.
  feed(fsm, "dog", 160); // suficiente para release, pero no es null
  const fired = feed(fsm, "tiger", 900);
  assert.deepEqual(fired, []);
  assert.deepEqual([...last(fsm).seq], ["tiger"], "sigue habiendo un solo tiger");
});

test("una colisión dispara TODOS los ids que comparten secuencia", () => {
  const ix = buildIndex([j("clone", ["ram", "snake", "tiger"]), j("rain", ["ram", "snake", "tiger"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "ram", HOLD);
  feed(fsm, "null", GAP_NULL);
  feed(fsm, "snake", HOLD);
  feed(fsm, "null", GAP_NULL);
  const fired = feed(fsm, "tiger", HOLD);
  assert.deepEqual(fired.sort(), ["clone", "rain"]);
});

test("un jutsu que es prefijo de otro espera T_CONFIRM antes de disparar", () => {
  const ix = buildIndex([j("corto", ["ox", "ram"]), j("largo", ["ox", "ram", "tiger"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "ox", HOLD);
  feed(fsm, "null", GAP_NULL);
  let fired = feed(fsm, "ram", HOLD);
  assert.deepEqual(fired, [], "completó 'corto' pero podría seguir hacia 'largo'");
  assert.deepEqual(last(fsm).pending, ["corto"]);

  // No sigue: pasa el tiempo de confirmación y dispara el corto.
  fired = feed(fsm, "null", FSM.T_CONFIRM_MS + 400);
  assert.deepEqual(fired, ["corto"]);
});

test("si el usuario continúa, dispara el largo y nunca el corto", () => {
  const ix = buildIndex([j("corto", ["ox", "ram"]), j("largo", ["ox", "ram", "tiger"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "ox", HOLD);
  feed(fsm, "null", GAP_NULL);
  feed(fsm, "ram", HOLD);
  feed(fsm, "null", 250); // gap corto: por debajo de T_CONFIRM acumulado
  const fired = feed(fsm, "tiger", HOLD);
  assert.deepEqual(fired, ["largo"]);
});

test("backtrack: un sello que rompe la secuencia rescata el sufijo válido", () => {
  const ix = buildIndex([j("a", ["dog", "ox", "ram"]), j("b", ["snake", "tiger"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "dog", HOLD);
  feed(fsm, "null", GAP_NULL);
  feed(fsm, "ox", HOLD);
  feed(fsm, "null", GAP_NULL);
  feed(fsm, "snake", HOLD); // [dog,ox,snake] inválido → sufijo [snake]
  assert.deepEqual([...last(fsm).seq], ["snake"]);
  feed(fsm, "null", GAP_NULL);
  const fired = feed(fsm, "tiger", HOLD);
  assert.deepEqual(fired, ["b"]);
});

test("timeout de gap resetea sin disparar si no hay pending", () => {
  const ix = buildIndex([j("corto", ["ox", "ram"])]);
  const fsm = new SealFsm(ix);
  feed(fsm, "ox", HOLD);
  const fired = feed(fsm, "null", FSM.T_GAP_MAX_MS + 500);
  assert.deepEqual(fired, []);
  assert.deepEqual([...last(fsm).seq], []);
});

test("onTrackFor se estrecha al avanzar la secuencia", () => {
  const ix = buildIndex([
    j("a", ["ox", "ram"]),
    j("b", ["ox", "tiger"]),
    j("c", ["dog", "ram"]),
  ]);
  const fsm = new SealFsm(ix);
  assert.equal(last(fsm).onTrackFor.length, 3, "vacía: todos alcanzables");
  feed(fsm, "ox", HOLD);
  const out = last(fsm);
  assert.deepEqual(out.onTrackFor.map((t) => t.id).sort(), ["a", "b"]);
  assert.equal(out.onTrackFor[0].remaining, 1);
});

test("catálogo real: los 6 sellos de Gōkakyū disparan LOS DOS jutsus de fuego", () => {
  const ix = buildIndex(data as unknown as Jutsu[]);
  const fsm = new SealFsm(ix);
  const seq: SealId[] = ["snake", "ram", "monkey", "boar", "horse", "tiger"];
  const fired: string[] = [];
  for (const s of seq) {
    fired.push(...feed(fsm, s, HOLD));
    fired.push(...feed(fsm, "null", GAP_NULL));
  }
  assert.deepEqual(fired.sort(), [
    "fire-release-great-fireball-technique",
    "fire-release-toad-oil-flame-bullet",
  ]);
});
