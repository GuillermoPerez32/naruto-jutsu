Assets de MediaPipe copiados aquí a propósito, no descargados en runtime:
la CSP de Tauri bloquea cualquier CDN y la app debe funcionar sin red.

  vision_wasm_internal.{wasm,js}  copiados de node_modules/@mediapipe/tasks-vision/wasm/
                                  (sólo la variante SIMD; no hacen falta nosimd ni module)
  hand_landmarker.task            https://storage.googleapis.com/mediapipe-models/
                                    hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task

Regenerar con: npm run sync-mediapipe
