# Respondo

Tu propia plataforma para automatizar los mensajes de **Instagram, Facebook Messenger y WhatsApp**: responde sola a
comentarios y DMs, capta emails, etiqueta a tus seguidores y te pasa la conversación cuando hace falta una persona.
Sin cuotas mensuales y con los datos en tu servidor.

## Qué hace

- **Automatizaciones** (lo que pone en marcha un flujo):
  - 💬 **Comentarios en publicaciones**: alguien comenta «GUIA» → le respondes en público (frases al azar para parecer
    natural) y le llega un DM con botones. En una publicación concreta o en todas.
  - 🔑 **Palabra clave por DM** (contiene, exacta o empieza por; sin importar mayúsculas ni tildes).
  - ↩️ **Respuestas a historias** y 📣 **menciones en historias**.
  - 🔗 **Enlaces y QR** `ig.me/m/tu_usuario?ref=codigo` / `m.me/pagina?ref=codigo`.
  - 👋 **Bienvenida** (primer mensaje de alguien nuevo) y 💤 **respuesta por defecto**, con «no repetir durante X horas».
- **Constructor visual de flujos**: arrastra pasos y únelos.
  - Mensaje (texto, imagen, hasta 3 botones que llevan a otro paso o abren un enlace, variables como `{{first_name|amigo}}`).
  - Pregunta (guarda la respuesta en un campo y comprueba que sea email, teléfono o número).
  - Esperar (segundos a días), Condición (etiqueta, campo, suscripción, ventana de 24 h), Acciones (etiquetas, campos,
    pasar a una persona, baja, webhook a Zapier/Make), Aleatorio A/B e Ir a otro flujo.
  - En cada paso ves cuántas veces se envió y cuántos clics tuvo cada botón.
- ✨ **Respuestas con IA** (Claude): el paso «Respuesta IA» contesta con la información de tu negocio, puede seguir
  conversando varios mensajes y te pasa la conversación cuando no sabe algo, piden una persona o hay una queja.
  En la bandeja, ✨ te redacta una respuesta para que la revises. Ver [Respuestas con IA](#respuestas-con-ia).
- **Bandeja** en tiempo real con todas las conversaciones: respondes tú, pausas el bot («Atender yo»), editas
  etiquetas, campos y notas, o le envías un flujo a mano.
- **Contactos** con búsqueda, filtro por etiqueta y exportación a CSV.
- **Difusiones** a un segmento (canales + etiquetas), ahora o programadas. Respetan la ventana de 24 h de Meta.
- 📋 **Plantillas de WhatsApp**: créalas desde el panel (con vista previa), sigue su aprobación y envíalas desde la
  bandeja, en difusiones o como paso de un flujo, también a quien lleva más de 24 h sin escribirte.
- **Simulador**: prueba todo (mensajes, comentarios, historias, enlaces, botones) sin conectar ninguna red.
- Panel con contraseña, instalable en el móvil, modo oscuro automático, copia de seguridad descargable.

## Probarlo en tu ordenador (2 minutos)

Necesitas [Node.js 20 o superior](https://nodejs.org).

```bash
cd respondo
```

```bash
npm install
```

```bash
npm start
```

Abre <http://localhost:3000>, crea tu contraseña y pulsa **Probar en el simulador**. Escribe `hola` o `guía`, o elige
«Comentario en post» y escribe `GUIA`. Ya vienen dos flujos de ejemplo que puedes editar.

Tests del motor: `npm test`.

## Prueba alfa gratis (solo para ver la interfaz)

Con la variable `RESPONDO_DEMO=1`, Respondo arranca con una tienda de ejemplo: canales de Instagram, Facebook y
WhatsApp ficticios, unos 20 contactos, conversaciones, estadísticas, plantillas y difusiones. Las cuentas de ejemplo no
envían nada a Meta, y en el panel aparece un aviso de que es una demostración. Para probarlo en tu ordenador:

```bash
RESPONDO_DEMO=1 RESPONDO_PLAN=premium npm start
```

Para tenerlo en internet gratis y abrirlo desde el móvil o pasárselo a alguien, usa **Render** (plan gratuito):

1. Crea una cuenta en <https://render.com> entrando con GitHub y dale acceso a este repositorio.
2. **New → Blueprint**, elige el repositorio y la rama donde esté Respondo. Render lee el archivo `render.yaml` de la
   raíz del repositorio.
3. Te pedirá `ADMIN_PASSWORD`: la contraseña para entrar al panel. Pon una larga.
4. Pulsa **Apply** y espera a que termine (unos minutos). La dirección será del tipo `https://respondo-demo-xxxx.onrender.com`.

Si el Blueprint diera algún error, hazlo a mano: **New → Web Service** → el repositorio → *Root Directory* `respondo`,
*Build Command* `npm ci --omit=dev`, *Start Command* `node server/index.js`, plan *Free*, y en *Environment* añade
`RESPONDO_DEMO=1`, `RESPONDO_PLAN=premium`, `NODE_VERSION=22` y `ADMIN_PASSWORD`.

Límites del plan gratuito: si nadie lo usa durante un rato se duerme y la siguiente visita tarda cerca de un minuto en
abrir; y al reiniciarse vuelve a los datos de ejemplo (no guarda lo que cambies). Para atender mensajes reales hace falta
un servidor siempre encendido con disco, como se explica a continuación.

## Ponerlo en internet

Meta solo envía los avisos (webhooks) a una dirección **HTTPS pública** que esté siempre encendida. Opciones:

- **Un VPS** (Hetzner, DigitalOcean, OVH… desde ~4 €/mes) con Docker:

  ```bash
  docker build -t respondo respondo
  ```

  ```bash
  docker run -d --name respondo --restart unless-stopped -p 3000:3000 -v respondo-data:/data -e ADMIN_PASSWORD='una-contraseña-larga' respondo
  ```

  Y delante un proxy con HTTPS automático, por ejemplo Caddy con una línea en su `Caddyfile`:
  `tudominio.com { reverse_proxy localhost:3000 }`.
- **Railway, Fly.io o Render** (plan de pago): despliega la carpeta `respondo` con su `Dockerfile` y monta un
  **volumen persistente** en `/data`. Sin volumen perderías contactos y flujos en cada reinicio. Los planes gratuitos
  que «duermen» el servidor no sirven: Meta deja de enviar avisos si no respondes rápido.

Variables de entorno (todas opcionales):

| Variable | Para qué |
| --- | --- |
| `PORT` | Puerto (3000 por defecto). |
| `DATA_DIR` | Carpeta de datos (`respondo/data` por defecto). |
| `ADMIN_PASSWORD` | Contraseña del panel. Si no la pones, la creas al abrirlo por primera vez. |
| `META_APP_SECRET` | Clave secreta de tu app de Meta (también se puede poner en el panel). |
| `META_VERIFY_TOKEN` | Token de verificación del webhook (si no, se genera uno). |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude para las respuestas con IA (también se puede poner en el panel). |
| `GRAPH_VERSION` | Versión de la API Graph (`v23.0` por defecto). |

Los datos se guardan en `DATA_DIR/db.json`. Haz copias desde **Canales y ajustes → Descargar copia de seguridad**
(no incluye los tokens).

## Conectar Instagram y Facebook

1. Tu Instagram tiene que ser **profesional (empresa o creador)** y estar vinculado a una página de Facebook.
   En la app de Instagram: Configuración → Mensajes → **Permitir acceso a los mensajes** (Herramientas conectadas).
2. En <https://developers.facebook.com/apps> crea una app de tipo **Empresa**. Añade los productos **Messenger** e
   **Instagram** (y **Webhooks** si no aparece).
3. En **Canales y ajustes** de Respondo copia la **URL del webhook** y el **token de verificación**. Pégalos en la
   configuración de webhooks de la app:
   - Página: suscríbete a `messages`, `messaging_postbacks`, `messaging_referrals` y `feed`.
   - Instagram: suscríbete a `messages`, `messaging_postbacks`, `messaging_referral`, `comments` y `mentions`.
4. Copia la **clave secreta** (Configuración de la app → Básica) en Respondo. Así se comprueba la firma de cada aviso.
5. En el [Explorador de la API Graph](https://developers.facebook.com/tools/explorer/) elige tu app, pide un token de
   usuario con `pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`,
   `pages_manage_engagement`, `instagram_basic`, `instagram_manage_messages` e `instagram_manage_comments`, y pégalo
   en **Conectar con Facebook**. Respondo añade tus páginas y sus Instagram y las suscribe a los eventos.
   Para que los tokens no caduquen, convierte antes el token en uno de larga duración (herramienta «Depurador de
   token de acceso» → «Ampliar token de acceso»).

### Importante: modo desarrollo y revisión de Meta

Mientras la app esté en **modo desarrollo**, Meta solo deja que el bot hable con personas que tengan un rol en la app
(tú y quien añadas como evaluador). Para responder a **cualquier seguidor** necesitas:

- **Verificar tu negocio** en el Business Manager.
- Pasar la **revisión de la app** pidiendo *acceso avanzado* a `pages_messaging`, `instagram_manage_messages`,
  `instagram_manage_comments` y `pages_manage_metadata`. Meta pide un vídeo del funcionamiento (el simulador y la
  bandeja te sirven para grabarlo) y una política de privacidad: Respondo publica una en `https://tudominio.com/privacidad`
  (edítala en `public/privacidad.html`).
- Poner la app en **modo en vivo**.

Es el mismo proceso que siguen las herramientas comerciales; la diferencia es que ellas ya lo han hecho por ti.

## Conectar WhatsApp

1. En tu app de Meta añade **WhatsApp** y registra tu número (WhatsApp → Configuración de la API).
2. Crea un **usuario del sistema** en el Business Manager con permiso sobre la app y la cuenta de WhatsApp y genera un
   token permanente con `whatsapp_business_messaging` y `whatsapp_business_management`.
3. En Respondo: **Añadir a mano** → WhatsApp → pega el **identificador del número de teléfono**, el token y el
   **identificador de la cuenta de WhatsApp Business** (lo necesitan las plantillas; está en la misma pantalla de
   Configuración de la API).
4. En la configuración de webhooks de WhatsApp usa la misma URL y token, y suscríbete a `messages`.

## Plantillas de WhatsApp

WhatsApp solo deja escribir libremente durante las 24 h siguientes al último mensaje de la persona. Fuera de esa
ventana hay que usar una **plantilla aprobada por Meta**.

- **Crear**: menú **Plantillas WhatsApp** → **Nueva plantilla**. Elige categoría (**Marketing** para novedades y
  ofertas; **Utilidad** para avisos de un pedido, cita o reserva), escribe el texto con variables {{1}}, {{2}}… y un
  ejemplo para cada una, y añade si quieres encabezado, pie y hasta 3 botones (respuesta rápida o enlace). Meta la
  revisa en minutos u horas; pulsa **Actualizar** para ver si ya está aprobada.
- **Enviar**:
  - En la **bandeja**, con el botón de plantilla junto al cuadro de texto.
  - En **Difusiones** → «Plantilla de WhatsApp»: llega a todos tus contactos de WhatsApp del segmento.
  - En un flujo, con el paso **Plantilla WhatsApp** (por ejemplo, tras «Esperar 2 días»). Sus botones de respuesta
    rápida se unen al paso siguiente igual que los de un mensaje.
- Las variables se rellenan con texto fijo o con datos del contacto: {{first_name}}, {{email}}…
- Fuera de un flujo, pulsar un botón de respuesta rápida pone en marcha la automatización cuya palabra clave coincide
  con el texto del botón.
- Meta cobra las conversaciones que se abren con plantilla según la categoría y el país del destinatario.

## Respuestas con IA

1. Crea una clave en <https://console.anthropic.com/settings/keys> (se paga por uso en tu cuenta de Anthropic).
2. En **Canales y ajustes → Respuestas con IA** pega la clave, elige el modelo y escribe la **información del negocio**:
   qué vendes, precios, envíos, horarios, devoluciones, preguntas frecuentes. La IA solo afirma lo que esté ahí. Usa
   **Probar** para ver cómo contesta.
3. Para que la IA atienda todo lo que no encaje en otra automatización: en **Automatizaciones** activa «Asistente IA»
   y desactiva «Respuesta por defecto» (y «Mensaje de bienvenida» si quieres que la IA salude también).
   O añade el paso **Respuesta IA** donde quieras dentro de cualquier flujo.

El paso «Respuesta IA» tiene dos salidas: **Al terminar** (la persona ya tiene lo que buscaba o se llegó al máximo de
respuestas) y **Necesita una persona** (no sabe la respuesta, piden hablar con alguien, hay una queja o la IA falla).
Si esa segunda salida no está conectada, el bot se pausa solo y la conversación aparece en **Bandeja → Para mí**.
Una palabra clave de otra automatización corta la conversación con la IA.

Modelos: **Opus 5.5** (mejor calidad, por defecto), **Sonnet 5.5** o **Haiku 5.5** (unas 40 veces más barato que Opus;
suficiente para preguntas frecuentes). Si un modelo declina responder, Opus y Sonnet reintentan automáticamente en
otro modelo; si aun así no hay respuesta, la conversación pasa a una persona.

## Planes: Gratis y Premium (beta)

| | Gratis | Premium |
| --- | --- | --- |
| Constructor de flujos, bandeja, comentarios, historias, enlaces, simulador | ✅ | ✅ |
| Contactos a los que responde el bot (el simulador no cuenta) | 500 | Sin límite |
| Automatizaciones activas | 3 | Sin límite |
| Respuestas con IA | — | ✅ |
| Plantillas de WhatsApp | — | ✅ |
| Difusiones | — | ✅ |

En Gratis, al pasar de 500 contactos los mensajes nuevos siguen llegando a la bandeja, pero el bot no responde a esas
personas. Si hay más de 3 automatizaciones activas, funcionan las 3 más antiguas.

**Tu propio servidor**: pon la variable `RESPONDO_PLAN=premium` y tendrás todo activado.

**Códigos Premium para la beta** (los generas tú, en tu ordenador):

1. Una sola vez, crea tus claves:

   ```bash
   npm run claves
   ```

   Guarda `keys/licencia-privada.pem` en un sitio seguro (no se sube a git: quien la tenga puede crear códigos).
   Sube `server/license-public.pem` al repositorio y despliega: con ella cada servidor comprueba que el código es tuyo.
2. Para cada persona de la beta, un código con su nombre y los días que dura (0 = sin caducidad):

   ```bash
   npm run codigo -- "Ana López" 90
   ```

3. La persona lo pega en **Canales y ajustes → Plan → Activar Premium**. Al caducar, su Respondo vuelve solo a Gratis.

Cuando salga al mercado, Premium se cobrará con licencias de Lemon Squeezy (como Subti) por esta misma vía. Los costes de
Meta (conversaciones de WhatsApp con plantilla) y de la IA los paga cada cuenta a Meta y a Anthropic directamente.

## Reglas de Meta que Respondo respeta

- **Ventana de 24 h**: solo puedes escribir a alguien durante las 24 h siguientes a su último mensaje. La bandeja te
  avisa y las difusiones omiten a quien esté fuera. En WhatsApp puedes escribir fuera de la ventana con una
  plantilla aprobada.
- **Respuesta privada a comentarios**: tras un comentario solo se puede enviar **un** mensaje privado hasta que la
  persona conteste. Pon botones en el primer mensaje del flujo para que la conversación siga.
- Botones: máximo 3, de hasta 20 caracteres.

## Estructura

```
respondo/
  server/index.js     servidor HTTP, API del panel, webhook, tiempo real (SSE)
  server/engine.js    motor: disparadores, recorrido de flujos, esperas, difusiones
  server/meta.js      envío y lectura de Messenger, Instagram y WhatsApp
  server/ai.js        respuestas con IA (Claude)
  server/plan.js      planes Gratis / Premium y códigos firmados
  scripts/licencias.js crear tus claves y los códigos Premium
  server/templates.js plantillas de WhatsApp (validar, rellenar variables)
  server/store.js     almacenamiento en JSON con escritura atómica
  server/seed.js      flujos de ejemplo
  public/             panel (HTML, CSS y JavaScript sin dependencias)
```
