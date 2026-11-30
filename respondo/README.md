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
- **Bandeja** en tiempo real con todas las conversaciones: respondes tú, pausas el bot («Atender yo»), editas
  etiquetas, campos y notas, o le envías un flujo a mano.
- **Contactos** con búsqueda, filtro por etiqueta y exportación a CSV.
- **Difusiones** a un segmento (canales + etiquetas), ahora o programadas. Respetan la ventana de 24 h de Meta.
- **Simulador**: prueba todo (mensajes, comentarios, historias, enlaces, botones) sin conectar ninguna red.
- Panel con contraseña, instalable en el móvil, modo oscuro automático, copia de seguridad descargable.

## Probarlo en tu ordenador (2 minutos)

Necesitas [Node.js 20 o superior](https://nodejs.org).

```bash
cd respondo
```

```bash
npm start
```

Abre <http://localhost:3000>, crea tu contraseña y pulsa **Probar en el simulador**. Escribe `hola` o `guía`, o elige
«Comentario en post» y escribe `GUIA`. Ya vienen dos flujos de ejemplo que puedes editar.

Tests del motor: `npm test`.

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
3. En Respondo: **Añadir a mano** → WhatsApp → pega el **identificador del número de teléfono** y el token.
4. En la configuración de webhooks de WhatsApp usa la misma URL y token, y suscríbete a `messages`.

## Reglas de Meta que Respondo respeta

- **Ventana de 24 h**: solo puedes escribir a alguien durante las 24 h siguientes a su último mensaje. La bandeja te
  avisa y las difusiones omiten a quien esté fuera. (WhatsApp permite plantillas aprobadas fuera de la ventana; no
  están incluidas todavía.)
- **Respuesta privada a comentarios**: tras un comentario solo se puede enviar **un** mensaje privado hasta que la
  persona conteste. Pon botones en el primer mensaje del flujo para que la conversación siga.
- Botones: máximo 3, de hasta 20 caracteres.

## Estructura

```
respondo/
  server/index.js     servidor HTTP, API del panel, webhook, tiempo real (SSE)
  server/engine.js    motor: disparadores, recorrido de flujos, esperas, difusiones
  server/meta.js      envío y lectura de Messenger, Instagram y WhatsApp
  server/store.js     almacenamiento en JSON con escritura atómica
  server/seed.js      flujos de ejemplo
  public/             panel (HTML, CSS y JavaScript sin dependencias)
```
