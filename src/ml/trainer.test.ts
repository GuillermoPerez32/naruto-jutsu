import { test } from "node:test";
import assert from "node:assert/strict";
import { f32ToB64, b64ToF32, Mlp, modelToJSON, modelFromJSON } from "./mlp.ts";
import { trainModel, DEFAULT_TRAIN } from "./trainer.ts";
import { toRecord } from "./dataset.ts";
import { fitNormalizer } from "../vision/features.ts";
import type { HandPair, Landmark } from "../vision/landmarker.ts";
import { CLASSES, type ClassId } from "../catalog/seals.ts";

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("serde base64 float32 hace round-trip exacto", () => {
  const a = new Float32Array([0.1 + 0.2, -1e-7, 42, Math.PI, -0, Infinity]);
  const b = b64ToF32(f32ToB64(a));
  assert.equal(b.length, a.length);
  for (let i = 0; i < a.length; i++) {
    assert.ok(Object.is(a[i], b[i]), `dim ${i}: ${a[i]} != ${b[i]}`);
  }
});

test("modelToJSON/modelFromJSON preserva pesos y forma", () => {
  const rnd = mulberry32(7);
  const mlp = new Mlp(209, 48, 13, rnd);
  const norm = fitNormalizer([]);
  // Las clases dimensionan la capa de salida: deben ser tantas como outDim.
  const json = modelToJSON(mlp, norm, CLASSES, {
    trainedAt: "t", samples: 0, valAccuracy: 0, perClassF1: {},
  });
  const back = modelFromJSON(json);
  assert.deepEqual([...back.mlp.W1], [...mlp.W1]);
  assert.deepEqual([...back.mlp.b2], [...mlp.b2]);
  assert.equal(back.mlp.hidden, 48);
});

test("el MLP tiene los 10.717 parámetros del plan", () => {
  const mlp = new Mlp(209, 48, 13);
  assert.equal(mlp.paramCount(), 209 * 48 + 48 + 48 * 13 + 13);
  assert.equal(mlp.paramCount(), 10717);
});

/** Genera un HandPair sintético alrededor de una base con jitter. */
function synthPair(rnd: () => number, base: number): HandPair {
  const hand = (seed: number): Landmark[] => {
    const lm: Landmark[] = [];
    const r = mulberry32(seed);
    for (let i = 0; i < 21; i++) {
      lm.push({
        x: r() * 0.3 + 0.35 + (rnd() - 0.5) * 0.01,
        y: r() * 0.3 + 0.3 + (rnd() - 0.5) * 0.01,
        z: r() * 0.05 + (rnd() - 0.5) * 0.005,
      });
    }
    return lm;
  };
  return {
    L: { image: hand(base), world: hand(base + 1) },
    R: { image: hand(base + 2), world: hand(base + 3) },
  };
}

test("entrena hasta separar 3 clases sintéticas (valida el backprop)", () => {
  // Un backprop roto no pasa de accuracy azarosa (~0.33): este test cubre la
  // corrección del gradiente sin la fragilidad de una comparación numérica.
  const rnd = mulberry32(123);
  const rows = [];
  const classes: ClassId[] = ["tiger", "ram", "null"];
  for (const [ci, cls] of classes.entries()) {
    for (let i = 0; i < 50; i++) {
      rows.push(toRecord(cls, synthPair(rnd, 1000 + ci * 100), 16 / 9));
    }
  }

  const { model, stats } = trainModel(rows, {
    ...DEFAULT_TRAIN,
    hidden: 16,
    epochs: 40,
    augmentPerSample: 1,
    capPerClass: 60,
    patience: 40,
    seed: 5,
  });

  assert.ok(stats.valAccuracy >= 0.9, `val accuracy ${stats.valAccuracy}`);
  assert.equal(model.featureDim, 209);
  assert.equal(model.classes.length, 13);
  assert.ok(stats.confusion.length === 13);
  // El JSON del modelo debe ser pequeño: ~60 KB para hidden=48, menos aquí.
  assert.ok(JSON.stringify(model).length < 120_000);
});

test("lanza si no hay clases suficientes", () => {
  const rnd = mulberry32(9);
  const rows = Array.from({ length: 10 }, () => toRecord("tiger", synthPair(rnd, 1), 16 / 9));
  assert.throws(() => trainModel(rows, DEFAULT_TRAIN), /2 clases/);
});
