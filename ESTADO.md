# Estado del proyecto

Detector de sellos de Naruto por webcam: mira tus manos, reconoce los 12 sellos del
zodiaco, los acumula en secuencia, identifica el jutsu y lo celebra con un efecto.

**Hecho:** milestones 1-5 (cámara, scaffold, MediaPipe, catálogo, lista).
**Falta:** milestones 6-10 (featurizer, MLP, FSM, VFX, empaquetado).
30 tests en verde. La app arranca, ve tus manos y dibuja el esqueleto, pero
**todavía no clasifica nada**: falta toda la cadena de reconocimiento.

Plan original: `~/.claude/plans/vamos-a-hacer-un-partitioned-thacker.md`

---

## Arquitectura

```
Webcam → MediaPipe HandLandmarker (WASM, en el webview)   ← HECHO
       → 21 landmarks × 2 manos (image + world)           ← HECHO
       → featurize() → vector de 209 dims                 ← FALTA
       → MLP 209→48→13 → softmax por frame                ← FALTA
       → suavizado EMA → FSM temporal → secuencia         ← FALTA
       → trie de prefijos → jutsu                         ← HECHO
       → efecto especial                                  ← FALTA
```

Rust/Tauri no hace visión: sólo ventana, filesystem y empaquetado. Todo el trabajo
interesante es TypeScript.

**Stack:** Tauri 2.11 + React 19 + Vite 7 + TS. `@mediapipe/tasks-vision` 0.10.35.
Sin TensorFlow.js, sin three.js, sin PixiJS.

---

## Hecho

### 1. Spike de cámara ✔

`getUserMedia` funciona en WKWebView: `FaceTime HD Camera · 1280x720 @ 30fps`.
Era el riesgo que podía tumbar el proyecto y está descartado.

**El plan se equivocaba en el porqué.** No hacía falta tocar nada de WKWebView:
wry ya implementa `requestMediaCapturePermissionForOrigin` y concede el permiso
por su cuenta, y el `NSCameraUsageDescription` va embebido en el binario incluso
en dev. Lo único necesario es lanzar un `.app` real con `open`; un binario suelto
colgando de un shell no interactivo lo deniega sin preguntar, porque TCC atribuye
la petición al proceso padre.

Config en `src-tauri/`: `Info.plist`, `Entitlements.plist`, CSP en `tauri.conf.json`.

### 2. Scaffold ✔

Tauri + React 19 + Vite + TS. Crate renombrado a `naruto-jutsu`, boilerplate del
template eliminado, perfil de release con `opt-level="z"`, LTO, `strip`,
`panic="abort"`, `codegen-units=1`.

### 3. MediaPipe local ✔

- `public/mediapipe/`: `.wasm`, `.js` y `hand_landmarker.task`. Verificado que
  cargan con 200 y **cero peticiones a CDN** (requisito de la CSP).
- `src/vision/landmarker.ts` — `canonicalizeHands()` asigna las manos a ranuras
  fijas L/R con las tres reglas del plan (etiquetas, empate por score, desempate
  geométrico). Devuelve null con <2 manos: los 12 sellos son a dos manos, así que
  menos de dos no es un sello y no hace falta ni featurizar.
- `src/vision/useHandTracking.ts` — cámara + bucle de detección + fps.
- `src/vision/SkeletonOverlay.tsx` — esqueleto sobre el vídeo.

**El frame va al modelo sin espejar**; el espejo es sólo CSS. Espejar antes de
inferir invierte las etiquetas de handedness y corrompe el dataset en silencio.

### 4. Catálogo desde Fandom ✔

- `scripts/scrape-fandom.mjs` — one-shot, no corre en la app.
- `scripts/fandom/parse.mjs` — parser del infobox, con 18 tests.
- `src/catalog/{seals,types,index}.ts` — vocabulario, tipos y trie de prefijos.
- `src/catalog/jutsu.data.json` + `src/assets/jutsu/*.webp` — generados.
- `scripts/fandom/rejects.txt` — informe de rechazos.

### 5. Sellos y lista ✔

- `scripts/slice-seals.mjs` — recorta `HandSeals.webp` (488×383, rejilla 4×3) en
  12 iconos de ~3 KB. Verificado visualmente.
- `src/ui/JutsuList.tsx` — buscador, filtro por naturaleza, atribución CC BY-SA.
- `src/ui/useVirtualList.ts` — virtualización con altura medida.
- `src/ui/SealGuide.tsx` — guía de sellos en grande sobre la cámara.

**Layout:** cámara a todo el alto, barra de **360px fijos** a la derecha (píxeles,
no %, para que los sellos no se estrujen). Sellos de 38px en la lista, 104px en la
guía. Los sellos y el nombre son clicables y abren la guía.

---

## Los datos reales de Fandom

Medidos ejecutando el scraper, no estimados:

| | |
|---|---|
| Páginas en `Category:Jutsu` | 3.026 |
| Declaran `hand signs` | 510 |
| **Sólo sellos del zodiaco** | **366** |
| **Detectables (≥2 sellos)** | **216** |
| Secuencias únicas | 197 |
| Secuencias que colisionan | 16 |
| Secuencias que son prefijo de otra | 19 (afectan a 26 jutsus) |
| Con imagen | 355/366 |

### Correcciones al plan descubiertas al ejecutarlo

- **366/216, no 365/215.** El parser encontró un tercer separador (`Ox -> Ram`,
  flecha ASCII) que el sondeo de planificación no contemplaba.
- **El jutsu insignia colisiona.** `Katon: Gōkakyū no Jutsu` comparte sus 6 sellos
  con `Katon: Gamayu Endan`, y **ambos son de fuego**, así que ni el efecto los
  distingue: la UI tiene que mostrar los dos. La peor colisión
  (`Boar→Dog→Bird→Monkey→Ram`, la de Kuchiyose) devuelve **cuatro** jutsus.
  Esto valida tipar `terminal` como array: con `string | null` el Gōkakyū habría
  desaparecido en silencio.
- **`MAX_SEQ_LEN` se queda en 32.** Hay un jutsu de 44 sellos
  (`Suiton: Suiryūdan`) pero incluye "Yang Water", que no es del zodiaco, así que
  es indetectable por otro motivo. La secuencia detectable más larga son 30.
- **El rango es inútil como filtro**: 174 de 216 detectables no lo declaran. El
  filtro que sirve es el de naturaleza. El rango se muestra si existe y ya.
- **67 de 216 no tienen naturaleza** → el efecto genérico de chakra no es un
  fallback secundario, es el grupo más grande. Hacerlo bien y primero.
- **`Suiton: Mizurappa` aparece dos veces**: no es un duplicado, son dos jutsus
  distintos (`Water Trumpet` y `Wild Water Wave`) con usuarios diferentes que
  Fandom romaniza igual y que además comparten sellos.

### Basura del wikitext que el parser ya maneja

Separadores mixtos (`,` / `→` / `->`), refs incrustadas dentro del valor
(`Monkey''Naruto'' episode 134`), sufijos de medio (`Tiger~anime`), alternativas
ambiguas (`dog or ram` → se rechaza), y sellos no-zodiaco: `technique specific
seal` (24), `clap hands` (18), `seal of confrontation` (17), `mirrored ram` (6).

**Vocabulario:** Fandom dice `Snake`/`Rabbit`, `HandSeals.webp` rotula
`Serpant`/`Hare`, el canon es `snake`/`hare`. El mapeo vive **sólo** en
`src/catalog/seals.ts`, que el scraper importa (Node 26 importa TS nativamente).

---

## Falta

### 6. Featurizer de 209 dims + modo entrenamiento

`src/vision/features.ts`. Ni `worldLandmarks` ni `landmarks` bastan solos:
`worldLandmarks` recentra cada mano en su propio centro (dos manos juntas y dos
separadas 30 cm dan vectores idénticos), y `landmarks` no tiene z comparable.

| Bloque | Fuente | Dims | Qué aporta |
|---|---|---|---|
| A — forma por mano | `worldLandmarks` | 120 | invariante a rotación 3D y distancia |
| B — relacional | `landmarks` x,y | 84 | el enganche entre manos (origen/escala **compartidos**) |
| C — orientación absoluta | `landmarks` | 4 | `cos/sin` de cada eje palmar |
| D — profundidad | `landmarks` | 1 | `log(r_L/r_R)` |

Detalles que importan:
- **Corregir el aspect ratio** (`x·(W/H)`) antes de cualquier distancia o ángulo:
  x e y vienen normalizadas por denominadores distintos.
- **Flip de quiralidad** (`σ_L=-1`, `σ_R=+1`) sobre la normal de la palma en el
  bloque A, o los marcos de las dos manos salen especulares.
- **Canonicalizar la rotación con la media circular de los dos ejes palmares**, no
  con `c_R − c_L`: en Tigre/Carnero/Caballo las manos están casi concéntricas y esa
  diferencia es ruido puro.
- **Nada de mirror-augmentation**: un Tigre espejado es otra pose.

Modo entrenamiento: captura N muestras por sello + una captura de transiciones
(~60 s) para la clase `null`. **El dataset guarda landmarks crudos, nunca
features**: si persistes el vector de 209, cualquier cambio en el featurizado
invalida todo lo grabado a mano. NDJSON en `AppLocalData`.

### 7. MLP + entrenamiento en worker

`src/ml/mlp.ts`, `src/ml/train.worker.ts`. MLP **209 → 48 (ReLU) → 13 (softmax)**,
10.717 parámetros, ~60 KB en float32/base64, ~40 µs por frame. Forward/backward y
Adam a mano (~120 líneas): meter TensorFlow.js costaría megabytes.

Augmentación ×5 a nivel de landmark (ruido, rotación in-plane ±12°, rotación 3D
±8°, escala ±10%). Con 100-300 muestras/clase no es opcional: es la diferencia
entre ~88% y ~97%.

**Rechazo de null en tres capas**, cada una con un trabajo distinto:
1. Pre-gate geométrico (<2 manos) — gratis, precisión perfecta. **Ya hecho** en
   `canonicalizeHands()`.
2. **Clase `null` entrenada** desde las transiciones: maneja la basura
   *estructurada*. Un Tigre a medio formar se parece genuinamente un 80% a Tigre y
   ningún umbral lo salva.
3. **Umbral `T_ACCEPT = 0.70`**: maneja lo out-of-distribution, donde el softmax es
   alegremente sobreconfiado.

Modelo a `AppData` con fallback al bundleado. Matriz de confusión y F1 por clase en
la UI. **El criterio es la celda Tigre/Carnero/Serpiente, no la accuracy global.**

### 8. FSM temporal

`src/detect/fsm.ts`. EMA sobre el **softmax de 13 dims** (no sobre etiquetas duras),
`τ = 80 ms`, `α = 1 − exp(−Δt/τ)` — independiente del frame rate, porque los frames
se caen y un α fijo cambiaría las constantes en silencio.

Estados: `IDLE → CANDIDATE → HELD → GAP → (MATCHED)`. `CANDIDATE` usa un
**integrador con fugas** (sube con Δt, baja con 2·Δt) en vez de resetear.

Constantes: `T_HOLD_MS 220`, `T_HOLD_REPEAT_MS 320`, `T_RELEASE_MS 120`,
`T_REARM_MS 150`, `T_GAP_MAX_MS 2500`, `T_SEQ_MAX_MS 12000`, `T_CONFIRM_MS 900`.

**El sello repetido** se resuelve estructuralmente: **desde `HELD` no se puede
comprometer nada**. Sujetar Tigre 3 s mantiene `releaseMs = 0` y nunca sale de
`HELD`. Repetir exige `HELD → GAP → CANDIDATE`, y esa arista pide 120 ms de que el
clasificador *no* diga Tigre — imposible con las manos aún en Tigre.

Al comprometer cada sello se camina el trie (`walk`); si deja de ser prefijo de
nada, **backtrack al sufijo válido más largo** (`longestValidSuffix`) en vez de
resetear. Ambas funciones ya existen y están testeadas.

Radial de progreso sobre el icono del sello: es lo que hace que `T_HOLD_MS` se
sienta como feedback y no como lag.

### 9. VFX

`src/vfx/engine.ts`, `src/vfx/presets.ts`. Canvas 2D propio con blending aditivo,
sin dependencias, ~250 líneas. Pool preasignado, cero allocs en el loop, ≤600
partículas. Anclado al **punto medio entre las manos**, para que salga de tus manos.

Presets por naturaleza, dimensionados con la distribución real de los 216:

| naturaleza | jutsus |
|---|---|
| **(sin naturaleza)** → chakra genérico | **67** ← el más usado |
| Water | 37 |
| Earth | 24 |
| Fire | 24 |
| Lightning | 18 |
| Wind | 16 |
| Yin | 12 |
| Wood | 11 |
| Crystal/Lava/Ice/Explosion/Dust | 20 |

Resolución: `vfxOverrides[jutsu.id] ?? byNature[jutsu.nature] ?? generic`.
Orden: genérico + los 5 elementos grandes primero (cubren 119 de 216), resto
después, overrides a mano al final. Respetar `prefers-reduced-motion`.

### 10. Adelgazar y empaquetar

El perfil de release ya está en `Cargo.toml`; falta medir el `.app` real.

**Presupuesto (corregido — el plan citaba tamaños comprimidos):**

| | plan | real |
|---|---|---|
| `vision_wasm_internal.wasm` | 3,0 MB | **10,6 MB** |
| `hand_landmarker.task` | 7,5 MB | 7,5 MB |
| imágenes de jutsu | 7,5 MB | 5,0 MB |
| iconos de sellos | — | 0,05 MB |
| Tauri + React + app | 5-8 MB | por medir |

El `.app` de **debug** va por 41 MB. Los ~18 MB de MediaPipe no se pueden reducir
(no hay variante lite del `.task`). Objetivo realista: ~30 MB en release.

### Opcional, medible

OpenCV.js (~8 MB) para preprocesar el frame en luz mala. Sólo entra si mueve la
aguja en precisión.

---

## Comandos

```bash
npm run tauri dev                    # dev (la cámara NO funciona: hace falta el .app)
npm run tauri build -- --debug --bundles app
open "src-tauri/target/debug/bundle/macos/Naruto Jutsu.app"

npm test                             # 30 tests
npm run scrape                       # regenera el catálogo (~4 min)
npm run slice-seals                  # recorta HandSeals.webp
npm run sync-mediapipe               # recopia el wasm desde node_modules
```

**Para probar la cámara hay que lanzar el `.app`**, no `tauri dev`: un binario
suelto no tiene identidad TCC y macOS deniega sin preguntar.

## Verificación pendiente

- **Features:** test con landmarks sintéticos — trasladar, escalar y rotar debe
  dejar A y B invariantes dentro de 1e-5, y C debe cambiar. Es la forma de cazar el
  signo de quiralidad y el aspect ratio, los dos bugs silenciosos probables.
- **FSM:** frames sintéticos — un frame de flicker no compromete; 3 s de Tigre da
  exactamente un Tigre; `[Tigre, null×5, Tigre]` da dos.
- **End-to-end:** hacer los 6 sellos de Gōkakyū frente a la cámara y ver la bola de
  fuego salir de las manos. Ojo: debe reportar **dos** jutsus (colisión con Gamayu
  Endan), no uno.
- **VFX:** 30 fps con el efecto más caro y el HandLandmarker a la vez — es el único
  punto donde compiten por GPU.
- **Tamaño:** `du -sh` del `.app` de release contra los ~30 MB.

## Licencias

El texto de Fandom es **CC BY-SA 3.0 y exige atribución**: cada entrada guarda su
`source` y la app lleva el pie de atribución. Las imágenes son screenshots del
anime marcados `{{Fair use|tv-screenshot}}` (copyright de Shueisha/Pierrot):
empaquetarlas está bien para uso personal, **revisar antes de distribuir**.
