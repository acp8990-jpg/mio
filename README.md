> **Nuevo:** [Subti](subti/), subtítulos animados automáticos (freemium). Ver `subti/README.md`.

# Takevo

> Antes se llamaba TeleClip. La base de datos, los ajustes y la caché conservan el nombre interno `teleclip`: si se cambia, los usuarios pierden sus proyectos.

Teleprompter **sin límite de caracteres** que **graba clip a clip** y une los clips en el propio móvil.
Es una app web instalable (PWA): funciona en Android y iPhone, sin servidores. Los vídeos no salen de tu dispositivo.

## Editor multipista

Al abrir la app: **Nuevo vídeo** (elige vídeos y fotos y edítalos) o **Teleprompter** (escribe y grábate), y debajo tus
proyectos. El editor tiene la vista previa arriba, la línea de tiempo en medio y las herramientas abajo.

- **Línea de tiempo por capas**, con el cabezal fijo en el centro: pista principal, vídeos y fotos superpuestos, textos y
  stickers, subtítulos y audio. Desliza para moverte, pellizca para ampliar, toca para seleccionar, tira de los bordes
  para recortar y mantén pulsado para mover, cambiar de fila o reordenar. Hay imán con los cortes y el cabezal, y las
  capas siguen a su clip cuando la pista principal cambia.
- **Sobre la vista previa**: mueve con un dedo, amplía y gira con dos (o con el tirador), con guías al centro.
- **Clips**: dividir, velocidad (0,25× a 4×, sin cambiar el tono), volumen, animaciones, 13 filtros, ajustes de color,
  encuadre, silencios, tomas del teleprompter, congelar, espejo, separar audio, pasar a capa, duplicar.
- **Textos**: 11 tipografías, estilos listos, color, fondo, contorno, sombra, máquina de escribir. **Stickers**.
- **Fotogramas clave** (rombo): posición, tamaño, giro y opacidad animados en clips y capas.
- **Transiciones**: toca el cuadradito entre dos clips (disolver, negro, destello, zoom, deslizar, subir, barrido, círculo).
- **Audio**: varias pistas, música que baja cuando hablas, voz en off, efectos de sonido, fundidos, mejora de voz.
- **Subtítulos**: del guion o creados con IA en el dispositivo (Whisper, el mismo motor que Subti); se corrige cada frase.
- **Deshacer y rehacer**, formato, fondo, logo, barra de progreso, portada y exportación en MP4 hasta 4K a 24, 30 o 60 fps.
- En ordenador: espacio (reproducir), S (dividir), Supr, Ctrl+Z / Ctrl+Mayús+Z, Ctrl+D, flechas, + y −, y arrastrar archivos.

### Fluidez

- **Copias ligeras** (`js/proxies.js`, `js/proxy-worker.js`): de los vídeos pesados (más de 1300 px, más de 35 fps o pocos
  fotogramas clave) se hace en un hilo aparte una copia de 960 px con un fotograma clave cada medio segundo. Se usa solo
  para editar; la exportación lee siempre el original. Se para mientras se reproduce, se desliza o se exporta, y se guarda
  para la próxima vez. Hasta 12 minutos por vídeo.
- **Saltos agrupados**: al deslizar solo hay una búsqueda en marcha y se atiende la última pedida, pintando cada
  fotograma que llega. Si se salta lejos, se ve antes una miniatura.
- **Tres reproductores** que se reutilizan, para no reabrir un vídeo reciente en cada corte.
- **Se dibuja a los fps del vídeo**, no a los de la pantalla, y si el móvil no llega se baja la resolución de la vista
  previa hasta pausar.

Los proyectos hechos con el editor anterior se convierten solos al abrirlos.

| Archivo | Qué hace |
|---|---|
| `js/model.js` | Modelo de edición (pistas, capas, fotogramas clave, deshacer) y conversión de proyectos antiguos |
| `js/tracks.js` | Línea de tiempo táctil dibujada en canvas (solo lo visible) |
| `js/player.js` | Vista previa: dos reproductores que se turnan en los cortes, capas de vídeo y audio |
| `js/proxies.js`, `js/proxy-worker.js` | Copias ligeras de los vídeos para editar con fluidez |
| `js/render.js` | Dibuja cada fotograma; lo usan igual la vista previa y la exportación |
| `js/export.js`, `js/audiomix.js` | Exportación a fps constantes y mezcla de todas las pistas |
| `js/editor.js` | Herramientas, paneles y gestos sobre la vista previa |

**Encuadre de la cámara** (botón «Encuadre» o ⚙ → Grabación):
- **Amplio**: pide a la cámara su imagen completa (4:3, como su modo foto) sin recortes ni zoom del navegador y la
  muestra entera, con bandas desenfocadas arriba y abajo. Es el ángulo amplio de la cámara del móvil.
- **Llenar**: la imagen ocupa todo el formato recortando los lados.
- **Automático** (por defecto): amplio con la cámara frontal y lleno con la trasera.
Además, al abrir la cámara se pone el zoom al mínimo que permita.

## Cómo se usa

1. **Guion**: pega o escribe el texto (o importa un `.txt`). Elige cómo dividirlo en clips:
   por párrafos (línea en blanco), por líneas, por frases o todo en un solo clip.
2. **Grabar**: la cámara se abre con el texto encima, cerca del objetivo.
   - ● graba el clip actual. Vuelve a pulsar para parar; el clip se guarda y pasa al siguiente fragmento.
   - **El texto sigue tu voz** (botón 🎙 arriba, o ⚙ → Voz):
     - *Siguiendo mis palabras*: reconoce lo que dices y va a esa palabra; si te paras, se para; si te
       saltas una frase, salta. Lo leído se atenúa y la palabra actual se resalta. Necesita internet.
     - *Mientras hablo*: avanza a la velocidad elegida solo cuando hablas (sin internet, cualquier navegador).
     - *A velocidad fija*.
   - **Vertical 9:16 u horizontal 16:9**: botón de formato arriba, o ⚙ → Grabación. La vista previa muestra
     exactamente el encuadre que se graba.
   - **Toca la imagen para enfocar** (y exponer) en ese punto; **mantén pulsado** para bloquear enfoque y
     exposición (aparece «AF bloqueado»). Funciona en Android con Chrome; en iPhone el navegador no lo permite
     y el enfoque es siempre automático.
   - **Mueve el cuadro de texto** arrastrando la barrita de arriba, y **cambia su tamaño** con la esquina inferior
     derecha. Se recuerda por separado con el móvil en vertical y en horizontal (⚙ → Texto → «Volver a colocar
     el texto arriba» lo devuelve a su sitio).
   - Toca el texto para pausar o reanudar. Arrástralo para colocarlo a mano y la lectura se resincroniza.
   - ▶ ensaya sin grabar. ⏮ ⏭ cambian de fragmento. ⟲ cambia de cámara.
   - ⚙ tiene cuatro pestañas:
     - **Texto**: velocidad, tamaño, alto y fondo, espejo, cuenta atrás, avanzar o parar solo.
     - **Voz**: modo, idioma del guion, sensibilidad del micrófono con medidor.
     - **Imagen**: **fondo** original, desenfocado (barra de 0 a 100), de un color o con una imagen tuya (detecta
       a la persona con MediaPipe; el modelo se descarga solo la primera vez, ~15 MB), **enfoque** automático o bloqueado, estilos (Natural, Vivo, Cálido, Frío, Retrato, Cine, B/N) y ajustes de exposición, brillo,
       contraste, luces, sombras, saturación, intensidad, temperatura, tinte, nitidez, suavizado de piel y viñeta.
       Más los controles propios de la cámara si el móvil los ofrece (zoom, exposición, balance de blancos,
       enfoque manual, linterna).
     - **Grabación**: formato, resolución (720p, 1080p, 4K), 30/60 fps, calidad de compresión y limpieza del
       sonido (reducción de ruido, cancelación de eco, volumen automático).
3. **Editar**: ver «Editor multipista» arriba.

## Exportación

- **Formato**: siempre MP4. Vídeo H.264 (si el dispositivo no puede a esa resolución, prueba H.265, VP9 o AV1
  dentro del MP4) y audio AAC. Si el navegador no tiene codificador AAC (Firefox, algunos Chrome), se usa uno
  WebAssembly incluido en la app.
- **Sin recodificar**: si los clips ya son H.264/AAC del mismo tamaño y eliges «Original», se unen al instante y sin pérdida.
- **Proporción**: si es casi estándar (9:16, 16:9, 1:1, 4:5, 3:4) se ajusta a la medida exacta. Un clip con
  otra proporción se encaja con bandas negras, sin recortar.
- **Memoria**: el MP4 se escribe directamente en el almacenamiento privado del navegador (OPFS) cuando está
  disponible, para que un 4K largo no agote la RAM del móvil.
- Calidad de exportación: ~0,1 bits por píxel (≈6 Mbps en 1080p, ≈25 Mbps en 4K).
- La grabación admite 720p, 1080p y 4K si la cámara del móvil lo permite.

## Cómo funciona por dentro

| Parte | Tecnología |
|---|---|
| Cámara y micrófono | `getUserMedia` |
| Encuadre y color | La cámara se dibuja en un canvas del tamaño exacto (p. ej. 1080×1920) y un shader WebGL aplica la corrección de color en la GPU. Se graba ese canvas: lo que ves es lo que se graba |
| Grabación de cada clip | `MediaRecorder`: MP4 H.264 si el navegador lo permite (iPhone, Chrome reciente) y si no WebM |
| Fondo desenfocado | MediaPipe Selfie Segmenter (Apache-2.0, en `vendor/mediapipe/`) + desenfoque gaussiano en varias pasadas en la GPU |
| Enfoque por toque | `pointsOfInterest` / `focusMode` de MediaStreamTrack (Image Capture) |
| Editor | `js/timeline.js` (análisis de voz, recortes, silencios, tiempo de cada palabra), `js/render.js` (dibujo común de vista previa y exportación), `js/player.js`, `js/editor.js` |
| Mezcla de audio | Web Audio `OfflineAudioContext`: voz con EQ, compresor y puerta; música con atenuación automática |
| Seguir la voz | Web Speech API + alineación tolerante a errores con el guion (`js/voice.js`); plan B por nivel del micrófono |
| Almacenamiento | IndexedDB para los clips y `localStorage` para el guion y los ajustes |
| Unir, reescalar y exportar a MP4 | [Mediabunny](https://github.com/Vanilagy/mediabunny) + `@mediabunny/aac-encoder` (MPL-2.0, incluidas en `vendor/`), sobre WebCodecs |
| Sin conexión | Service worker (`sw.js`) |

No hay paso de compilación: es HTML, CSS y JavaScript sin dependencias que instalar.

## Probar en local

```bash
python3 -m http.server 8000
# abre http://localhost:8000
```

La cámara solo funciona en `https://` o en `localhost`. Para usarla en el móvil, publícala con HTTPS,
por ejemplo con GitHub Pages (Settings → Pages → rama y carpeta raíz), Netlify o Cloudflare Pages.
Luego, en el móvil: «Añadir a pantalla de inicio».

## Ideas para siguientes versiones

- Reconocimiento de voz sin internet (p. ej. sherpa-onnx o Vosk en WebAssembly).

## Protección de los vídeos (Takevo y Subti)

- `js/safety.js`: diario de grabación (cada trozo grabado se guarda al momento y se recupera si la app se cierra), tomas pendientes de Subti y formato del archivo de copia.
- `js/safety-ui.js` y `css/safety.css`: avisos de la pantalla de inicio y panel «Copia de seguridad».
- En iPhone, la app instalada no comparte los datos con Safari: para pasar los proyectos hay que guardar una copia y abrirla desde la app instalada.
