import type { Jutsu, Nature } from "../catalog/index.ts";

export interface VfxPreset {
  id: string;
  /** Partículas por disparo. El pool global son 600: ningún preset debe pasarlo. */
  count: number;
  lifeMs: [number, number];
  /** Velocidad en fracciones de alto de canvas por segundo. */
  speed: [number, number];
  /** Radio en px a altura de referencia (800px). */
  size: [number, number];
  /** Fracciones de alto/s². Negativo = flota hacia arriba. */
  gravity: number;
  /** Frenado exponencial por segundo. */
  drag: number;
  /** 0..1: parpadeo de alpha por frame. Alto para rayo/fuego. */
  flicker: number;
  palette: readonly string[];
  emitter: "burst" | "jet" | "ring" | "arc" | "rise";
  flash?: { color: string; ms: number };
}

/**
 * El efecto genérico de chakra NO es un fallback secundario: 67 de los 216
 * jutsus detectables no declaran naturaleza — es el grupo más grande. Por eso
 * está afinado primero.
 */
export const GENERIC: VfxPreset = {
  id: "chakra",
  count: 220,
  lifeMs: [500, 1100],
  speed: [0.15, 0.55],
  size: [2, 5],
  gravity: -0.06,
  drag: 1.6,
  flicker: 0.15,
  palette: ["#5ac8fa", "#8fd6ff", "#c9ecff", "#3f8fd2"],
  emitter: "burst",
  flash: { color: "#5ac8fa", ms: 110 },
};

const FIRE: VfxPreset = {
  id: "fire",
  count: 300,
  lifeMs: [400, 1000],
  speed: [0.2, 0.7],
  size: [2.5, 7],
  gravity: -0.25,
  drag: 1.8,
  flicker: 0.45,
  palette: ["#ff9f0a", "#ff6a00", "#ffd60a", "#ff3b30", "#fff1c9"],
  emitter: "jet",
  flash: { color: "#ff8830", ms: 150 },
};

const BY_NATURE: Partial<Record<Nature, VfxPreset>> = {
  fire: FIRE,
  water: {
    id: "water",
    count: 280,
    lifeMs: [500, 1200],
    speed: [0.25, 0.8],
    size: [2, 5.5],
    gravity: 0.5,
    drag: 1.2,
    flicker: 0.1,
    palette: ["#39a0e5", "#7fd0ff", "#c7ecff", "#1668a5"],
    emitter: "jet",
    flash: { color: "#3aa0e0", ms: 100 },
  },
  earth: {
    id: "earth",
    count: 200,
    lifeMs: [500, 1100],
    speed: [0.25, 0.6],
    size: [3, 8],
    gravity: 0.9,
    drag: 0.8,
    flicker: 0.05,
    palette: ["#a07040", "#7a5230", "#c9a06a", "#544038"],
    emitter: "rise",
  },
  wind: {
    id: "wind",
    count: 240,
    lifeMs: [350, 800],
    speed: [0.6, 1.2],
    size: [1.5, 3.5],
    gravity: 0,
    drag: 0.9,
    flicker: 0.2,
    palette: ["#b7f5c9", "#e6fff0", "#8fd6a8", "#ffffff"],
    emitter: "ring",
  },
  lightning: {
    id: "lightning",
    count: 260,
    lifeMs: [120, 420],
    speed: [1.2, 2.4],
    size: [1.5, 3],
    gravity: 0,
    drag: 0.4,
    flicker: 0.8,
    palette: ["#ffffff", "#ffe86b", "#9fd8ff", "#fff9d6"],
    emitter: "arc",
    flash: { color: "#ffffff", ms: 90 },
  },
  yin: {
    id: "yin",
    count: 180,
    lifeMs: [700, 1500],
    speed: [0.08, 0.3],
    size: [3, 7],
    gravity: -0.04,
    drag: 1.4,
    flicker: 0.25,
    palette: ["#8e5be8", "#5e3fa8", "#c9aef5", "#2c1b52"],
    emitter: "burst",
  },
  wood: {
    id: "wood",
    count: 200,
    lifeMs: [600, 1300],
    speed: [0.2, 0.55],
    size: [2.5, 6],
    gravity: -0.15,
    drag: 1.5,
    flicker: 0.08,
    palette: ["#63b75a", "#3c8a37", "#a8df9a", "#7a5230"],
    emitter: "rise",
  },
  crystal: {
    id: "crystal",
    count: 220,
    lifeMs: [400, 1000],
    speed: [0.3, 0.8],
    size: [1.5, 4],
    gravity: 0.35,
    drag: 0.9,
    flicker: 0.5,
    palette: ["#cdb9f7", "#efe7ff", "#a58ae8", "#ffffff"],
    emitter: "burst",
    flash: { color: "#cdb9f7", ms: 90 },
  },
  lava: {
    id: "lava",
    count: 240,
    lifeMs: [500, 1200],
    speed: [0.3, 0.8],
    size: [3, 8],
    gravity: 0.6,
    drag: 1.0,
    flicker: 0.35,
    palette: ["#ff6a00", "#d63c10", "#ffd60a", "#8a2a08"],
    emitter: "jet",
    flash: { color: "#ff5a20", ms: 130 },
  },
  ice: {
    id: "ice",
    count: 200,
    lifeMs: [600, 1400],
    speed: [0.1, 0.45],
    size: [2, 5],
    gravity: 0.15,
    drag: 1.8,
    flicker: 0.3,
    palette: ["#bfeaff", "#e8f8ff", "#7fd0ff", "#ffffff"],
    emitter: "burst",
  },
  explosion: {
    id: "explosion",
    count: 340,
    lifeMs: [250, 800],
    speed: [0.8, 1.8],
    size: [2.5, 7],
    gravity: 0.2,
    drag: 1.2,
    flicker: 0.4,
    palette: ["#ffd60a", "#ff9f0a", "#ffffff", "#ff3b30"],
    emitter: "burst",
    flash: { color: "#ffcf6a", ms: 170 },
  },
  dust: {
    id: "dust",
    count: 180,
    lifeMs: [700, 1600],
    speed: [0.1, 0.35],
    size: [2.5, 6.5],
    gravity: -0.02,
    drag: 1.1,
    flicker: 0.12,
    palette: ["#b8b2a5", "#d8d2c5", "#8a8478", "#efe9dc"],
    emitter: "rise",
  },
};

/**
 * Overrides por id para los icónicos. Se resuelve:
 * override por id → preset por naturaleza → genérico.
 */
const OVERRIDES: Record<string, VfxPreset> = {
  "fire-release-great-fireball-technique": {
    ...FIRE,
    id: "gokakyu",
    count: 460,
    size: [3, 10],
    speed: [0.25, 1.0],
    flash: { color: "#ff8830", ms: 220 },
  },
};

export function vfxFor(jutsu: Jutsu): VfxPreset {
  return OVERRIDES[jutsu.id] ?? (jutsu.nature ? BY_NATURE[jutsu.nature] : undefined) ?? GENERIC;
}
