import { test } from "node:test";
import assert from "node:assert/strict";
import { toRecord, serialize, parse, countByClass } from "./dataset.ts";
import { featurize, pairFromRaw, FEATURE_DIM } from "../vision/features.ts";
import type { HandPair, Landmark } from "../vision/landmarker.ts";

function hand(seed: number): Landmark[] {
  const lm: Landmark[] = [];
  let a = seed;
  const rnd = () => {
    a = (a * 1103515245 + 12345) & 0x7fffffff;
    return a / 0x7fffffff;
  };
  for (let i = 0; i < 21; i++) lm.push({ x: rnd(), y: rnd(), z: rnd() * 0.1 });
  return lm;
}

const pair = (): HandPair => ({
  L: { image: hand(1), world: hand(2) },
  R: { image: hand(3), world: hand(4) },
});

test("un registro guarda 63 números por mano", () => {
  const r = toRecord("tiger", pair(), 16 / 9);
  assert.equal(r.cls, "tiger");
  assert.equal(r.aspect, 16 / 9);
  for (const k of ["imgL", "imgR", "wrlL", "wrlR"] as const) {
    assert.equal(r[k].length, 63, k);
  }
});

test("ida y vuelta por NDJSON", () => {
  const rows = [toRecord("tiger", pair(), 1.77), toRecord("null", pair(), 1.77)];
  const { rows: back, skipped } = parse(serialize(rows));
  assert.equal(skipped, 0);
  assert.deepEqual(back, rows);
});

test("las líneas corruptas se saltan sin perder el resto", () => {
  const good = serialize([toRecord("ram", pair(), 1.77)]);
  const text = ["{roto", good, "", '{"cls":"ox"}', good].join("\n");
  const { rows, skipped } = parse(text);
  assert.equal(rows.length, 2, "las dos buenas sobreviven");
  assert.equal(skipped, 2, "la rota y la incompleta se descartan");
});

test("el registro guarda landmarks crudos, no features", () => {
  // Ésta es la garantía que permite cambiar el featurizado sin regrabar nada.
  const r = toRecord("snake", pair(), 16 / 9);
  const json = JSON.stringify(r);
  assert.ok(!json.includes("features"));
  assert.equal(r.imgL.length + r.imgR.length + r.wrlL.length + r.wrlR.length, 252);
  assert.notEqual(252, FEATURE_DIM, "252 crudos != 209 features");
});

test("un registro se puede re-featurizar tras el ida y vuelta", () => {
  const p = pair();
  const original = featurize(p, 16 / 9);
  const { rows } = parse(serialize([toRecord("dog", p, 16 / 9)]));
  const r = rows[0];
  const restored = featurize(pairFromRaw(r.imgL, r.imgR, r.wrlL, r.wrlR), r.aspect);

  let max = 0;
  for (let i = 0; i < FEATURE_DIM; i++) max = Math.max(max, Math.abs(original[i] - restored[i]));
  // El redondeo a 4/5 decimales mete algo de error, pero muy por debajo del ruido
  // del propio MediaPipe.
  assert.ok(max < 0.02, `deriva por redondeo demasiado alta: ${max}`);
});

test("countByClass", () => {
  const rows = [
    toRecord("tiger", pair(), 1.77),
    toRecord("tiger", pair(), 1.77),
    toRecord("null", pair(), 1.77),
  ];
  const c = countByClass(rows);
  assert.equal(c.get("tiger"), 2);
  assert.equal(c.get("null"), 1);
  assert.equal(c.get("ram"), undefined);
});

test("el redondeo mantiene el fichero pequeño", () => {
  const bytes = serialize([toRecord("tiger", pair(), 16 / 9)]).length;
  // ~1.5 KB por muestra ⇒ 3.600 muestras ≈ 5-6 MB. Irrelevante en disco y
  // re-featurizable en ~50 ms.
  assert.ok(bytes < 2000, `${bytes} bytes por muestra`);
});
