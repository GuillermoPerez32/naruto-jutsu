/**
 * Tests del parser sobre basura observada en naruto.fandom.com.
 * Ejecutar: node --test scripts/fandom/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSeals, parseImage, parseRank, parseNature, parseList, field, slugify } from "./parse.mjs";

test("secuencia limpia separada por comas", () => {
  assert.deepEqual(parseSeals("Snake, Ram, Monkey, Boar, Horse, Tiger").seals, [
    "snake", "ram", "monkey", "boar", "horse", "tiger",
  ]);
});

test("normaliza el vocabulario de Fandom al canónico", () => {
  // Fandom dice Snake/Rabbit; nuestro canon es snake/hare.
  assert.deepEqual(parseSeals("Rabbit, Serpent").seals, ["hare", "snake"]);
});

test("separador de flecha (9 entradas reales lo usan)", () => {
  assert.deepEqual(parseSeals("Snake → Ram → Monkey → Tiger").seals, [
    "snake", "ram", "monkey", "tiger",
  ]);
});

test("refs incrustadas dentro del valor", () => {
  // Caso real de `Fire Release: Flame Bullet`.
  assert.deepEqual(parseSeals("Rat, Tiger<ref>Naruto chapter 1</ref>").seals, ["rat", "tiger"]);
});

test("cursivas incrustadas: Monkey''Naruto'' episode 134", () => {
  // Al quitar las cursivas queda `Monkey episode 134`, que no es un sello.
  // Rechazar es lo correcto: la fuente es ambigua.
  assert.ok(parseSeals("Monkey''Naruto'' episode 134").reject);
});

test("sufijos de medio: Tiger~anime", () => {
  assert.deepEqual(parseSeals("Tiger~anime, Ram~game").seals, ["tiger", "ram"]);
});

test("alternativas ambiguas se rechazan", () => {
  assert.match(parseSeals("Dog or Ram").reject, /alternativa/);
  assert.match(parseSeals("Tiger or technique specific seal").reject, /alternativa/);
});

test("sellos no-zodiaco se rechazan", () => {
  assert.match(parseSeals("Technique specific seal").reject, /no-zodiaco/);
  assert.match(parseSeals("Clap hands").reject, /no-zodiaco/);
  assert.match(parseSeals("Snake, Seal of Confrontation").reject, /no-zodiaco/);
  assert.match(parseSeals("Mirrored Ram").reject, /no-zodiaco/);
});

test("none y vacío", () => {
  assert.ok(parseSeals("None").reject);
  assert.ok(parseSeals("").reject);
  assert.ok(parseSeals(null).reject);
});

test("enlaces wiki", () => {
  assert.deepEqual(parseSeals("[[Snake]], [[Hand seal|Tiger]]").seals, ["snake", "tiger"]);
});

test("secuencia larga real (30 sellos) se admite", () => {
  const long = Array(30).fill("Tiger").join(", ");
  assert.equal(parseSeals(long).seals.length, 30);
});

test("imagen: primer archivo, sin leyenda", () => {
  assert.equal(
    parseImage("Grandfire Ball.PNG; As a ball of flames.\nObito using fire.png; As a flame-thrower."),
    "Grandfire Ball.PNG",
  );
});

test("rango", () => {
  assert.equal(parseRank("C"), "C");
  assert.equal(parseRank("B-rank"), "B");
  assert.equal(parseRank(null), null);
  assert.equal(parseRank("None"), null);
});

test("naturaleza", () => {
  assert.equal(parseNature("Fire Release"), "fire");
  assert.equal(parseNature("Kekkei Genkai, Wood Release"), "wood");
  assert.equal(parseNature(null), null);
  assert.equal(parseNature("Ninjutsu"), null);
});

test("field corta en el siguiente campo", () => {
  const wt = "{{Infobox/Jutsu\n|romaji=Katon: Gōkakyū no Jutsu\n|jutsu rank=C\n}}";
  assert.equal(field(wt, "romaji"), "Katon: Gōkakyū no Jutsu");
  assert.equal(field(wt, "jutsu rank"), "C");
});

test("field devuelve null si falta o está vacío", () => {
  const wt = "{{Infobox/Jutsu\n|romaji=X\n|jutsu rank=\n}}";
  assert.equal(field(wt, "jutsu rank"), null);
  assert.equal(field(wt, "nope"), null);
});

test("users con sufijos de medio", () => {
  assert.deepEqual(parseList("Itachi Uchiha, Sasuke Uchiha~anime, Shisui~novel"), [
    "Itachi Uchiha", "Sasuke Uchiha", "Shisui",
  ]);
});

test("slugify", () => {
  assert.equal(slugify("Fire Release: Great Fireball Technique"), "fire-release-great-fireball-technique");
  assert.equal(slugify("Katon: Gōkakyū no Jutsu"), "katon-gokakyu-no-jutsu");
});
