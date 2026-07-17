import { BaseDirectory, exists, mkdir, readTextFile, writeTextFile, remove } from "@tauri-apps/plugin-fs";
import { parse, serialize, type SampleRecord } from "./dataset.ts";

/**
 * El dataset va a AppLocalData y el modelo a AppData a propósito: el dataset es
 * volumen (megas, específico de esta máquina y de estas manos) y el modelo es
 * configuración del usuario (60 KB, tiene sentido que se sincronice).
 */
const DATASET = "dataset.ndjson";
const MODEL = "model.json";

const DATASET_DIR = BaseDirectory.AppLocalData;
const MODEL_DIR = BaseDirectory.AppData;

/** True dentro de Tauri; false en un navegador suelto (dev del frontend). */
export const hasFs = () => "__TAURI_INTERNALS__" in window;

async function ensureDir(dir: BaseDirectory) {
  try {
    await mkdir("", { baseDir: dir, recursive: true });
  } catch {
    // Ya existe: mkdir recursivo lanza igualmente en algunas plataformas.
  }
}

export async function loadDataset(): Promise<{ rows: SampleRecord[]; skipped: number }> {
  if (!hasFs() || !(await exists(DATASET, { baseDir: DATASET_DIR }))) {
    return { rows: [], skipped: 0 };
  }
  return parse(await readTextFile(DATASET, { baseDir: DATASET_DIR }));
}

export async function saveDataset(rows: readonly SampleRecord[]): Promise<void> {
  if (!hasFs()) return;
  await ensureDir(DATASET_DIR);
  await writeTextFile(DATASET, serialize(rows), { baseDir: DATASET_DIR });
}

export async function clearDataset(): Promise<void> {
  if (!hasFs() || !(await exists(DATASET, { baseDir: DATASET_DIR }))) return;
  await remove(DATASET, { baseDir: DATASET_DIR });
}

export async function loadUserModel(): Promise<unknown | null> {
  if (!hasFs() || !(await exists(MODEL, { baseDir: MODEL_DIR }))) return null;
  try {
    return JSON.parse(await readTextFile(MODEL, { baseDir: MODEL_DIR }));
  } catch {
    return null;
  }
}

export async function saveUserModel(model: unknown): Promise<void> {
  if (!hasFs()) return;
  await ensureDir(MODEL_DIR);
  await writeTextFile(MODEL, JSON.stringify(model), { baseDir: MODEL_DIR });
}
