import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from "@mediapipe/tasks-vision";

/** Un punto de MediaPipe. `z` es relativo a la muñeca de SU mano, no comparable entre manos. */
export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface Hand {
  /** Espacio de imagen, normalizado [0,1]. x e y comparten marco entre manos; z no. */
  image: Landmark[];
  /** Metros, recentrado en el centro de SU mano. No conserva la relación entre manos. */
  world: Landmark[];
}

/** Las dos manos asignadas a ranuras fijas por lateralidad anatómica del usuario. */
export interface HandPair {
  L: Hand;
  R: Hand;
}

const MIN_HANDEDNESS_SCORE = 0.6;

/**
 * Asigna las manos a las ranuras L/R.
 *
 * Devuelve null si no hay exactamente dos manos: los 12 sellos son a dos manos,
 * así que menos de dos no es un sello por definición y no hace falta ni featurizar.
 */
export function canonicalizeHands(result: HandLandmarkerResult): HandPair | null {
  if (result.landmarks.length < 2 || result.worldLandmarks.length < 2) return null;

  const hands = [0, 1].map((i) => ({
    image: result.landmarks[i],
    world: result.worldLandmarks[i],
    label: result.handedness[i]?.[0]?.categoryName ?? "",
    score: result.handedness[i]?.[0]?.score ?? 0,
  }));

  const [a, b] = hands;
  let leftIdx: number;

  if (a.label !== b.label && a.score >= MIN_HANDEDNESS_SCORE && b.score >= MIN_HANDEDNESS_SCORE) {
    leftIdx = a.label === "Left" ? 0 : 1;
  } else if (a.label === b.label && (a.score >= MIN_HANDEDNESS_SCORE || b.score >= MIN_HANDEDNESS_SCORE)) {
    // MediaPipe etiqueta ambas manos igual cuando están entrelazadas, que es
    // justo lo que pasa en los sellos. La de mayor score conserva su etiqueta.
    const confident = a.score >= b.score ? 0 : 1;
    const confidentIsLeft = hands[confident].label === "Left";
    leftIdx = confidentIsLeft ? confident : 1 - confident;
  } else {
    // Sin confianza en las etiquetas: desempate geométrico. En un frame SIN
    // espejar, la mano izquierda del usuario aparece con x media MAYOR.
    const meanX = (h: (typeof hands)[number]) =>
      h.image.reduce((s, p) => s + p.x, 0) / h.image.length;
    leftIdx = meanX(a) > meanX(b) ? 0 : 1;
  }

  const L = hands[leftIdx];
  const R = hands[1 - leftIdx];
  return {
    L: { image: L.image, world: L.world },
    R: { image: R.image, world: R.world },
  };
}

export async function createHandLandmarker(): Promise<HandLandmarker> {
  // Assets locales: la CSP de Tauri bloquea los CDN y la app funciona sin red.
  const fileset = await FilesetResolver.forVisionTasks("/mediapipe");
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: "/mediapipe/hand_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

/** Aristas del esqueleto de la mano, para dibujar. */
export const HAND_CONNECTIONS: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
