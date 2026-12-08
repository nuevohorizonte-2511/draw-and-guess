# Draw & Guess --- Arquitectura técnica

**Versión:** 1.0\
**Fecha:** 4 de diciembre de 2026

## 1. Arquitectura elegida

Arquitectura serverless basada en Cloudflare:

-   Frontend: React + TypeScript + Vite.
-   Backend HTTP: Cloudflare Workers.
-   Desarrollo local: `@cloudflare/vite-plugin`, que ejecuta el Worker,
    el Durable Object y D1 dentro de `workerd` con los bindings reales.
-   Estado y tiempo real por sala: Durable Objects con almacenamiento
    SQLite.
-   Persistencia global: Cloudflare D1.
-   Comunicación en vivo: WebSocket.
-   Repositorio: GitHub.
-   Desarrollo asistido: OpenCode.

Se utilizará un solo repositorio. No se necesita servidor Node.js
permanente.

## 2. Diagrama lógico

``` text
Navegador (React)
  | HTTPS: API, perfil, ranking, catálogo
  v
Cloudflare Worker
  |-- valida credencial y permisos
  |-- crea/resuelve sala
  |-- enruta mensajes HTTP
  |
  +---- WebSocket ----> Durable Object: GameRoom(roomId)
  |                       |-- conexiones activas
  |                       |-- estado de partida
  |                       |-- temporizador y alarmas
  |                       |-- palabra secreta
  |                       |-- validación de respuestas
  |                       |-- puntuación
  |                       |-- difusión de eventos
  |                       |
  |                       +---- D1: persistencia de perfil/resultados
  |
  +--------------------> D1
```

## 3. Responsabilidades por componente

### 3.1 Frontend

Responsable de: - Renderizar pantallas. - Capturar acciones de
usuario. - Dibujar localmente con Canvas. - Enviar lotes de trazos. -
Recibir y reproducir eventos. - Mostrar temporizador basado en la hora
de cierre enviada por servidor. - Mantener estado visual y reconectar. -
Nunca decidir resultados definitivos.

El cliente puede hacer validaciones de experiencia de usuario, pero el
servidor repite todas las validaciones críticas.

### 3.2 Cloudflare Worker

Responsable de: - Rutas HTTP. - Validar credenciales. - Crear sala y
generar código. - Resolver código a identificador de sala. - Autorizar
la conexión WebSocket. - Aplicar límites de peticiones. - Consultar D1
para perfiles, estadísticas y ranking. - Enviar peticiones al Durable
Object correcto.

No debe mantener en memoria global estado de una sala.

### 3.3 Durable Object `GameRoom`

Una instancia por sala. Es la autoridad de la partida.

Responsable de: - Lobby y miembros. - Estado actual. - Orden de
turnos. - Configuración de partida. - Equipos. - Selección y secreto de
palabra. - Temporizador y transiciones. - Recepción y distribución de
trazos. - Chat y respuestas. - Puntuaciones. - Reconexión y snapshots. -
Cierre y persistencia del resultado.

Usar almacenamiento SQLite del Durable Object para datos que deban
sobrevivir a reinicios de la instancia: estado mínimo de sala,
configuración, miembros, secuencia y snapshot actual del lienzo si es
necesario. No almacenar indefinidamente cada punto de cada trazo.

**Fase 2 implementada:** además de `lobby` y `members`, el DO conserva
`canvas_state` (secuencia) y `canvas_strokes` (lotes aceptados). El
historial se limita a 1200 trazos, se vacía al limpiar y al cerrar la
sala, y nunca se escribe en D1. Los snapshots enviados por WebSocket se
recortan a 512 KiB por el final si el historial acumulado es mayor.

**Fase 3 implementada:** el DO añade las tablas `game` (fase, ronda,
turno, temporizador, dibujante, palabra secreta, opciones, pistas y
resultados) y `game_players` (participantes, posición, puntos y
aciertos). La palabra y las opciones nunca salen del servidor hacia
adivinadores. Las alarmas del DO seleccionan palabra, revelan pistas,
cierran el turno y rotan al dibujante sin depender de mensajes del
cliente. La lógica pura vive en `shared/game.ts` y
`worker/game/logic.ts`; el banco de palabras, solo en
`worker/game/words.ts`, fuera del bundle del cliente.

**Fase 4 implementada:** `members` y `game_players` incorporan `team_id`;
`game` guarda `mode`, `categories_json`, `difficulty` y
`custom_word_mode`; y se añade `room_words` con las palabras propias de la
sala (`id`, `word`, `normalized` único y `created_at`). Los Durable
Objects existentes se migran con `ensureColumn` sin perder estado y sin
migración D1. El reparto de equipos, el orden intercalado de turnos y la
construcción del pool (`buildWordPool`) son funciones puras y probadas en
`shared/game.ts` y `worker/game/logic.ts`. Las palabras de sala están
aisladas por DO, se borran al cerrar la sala y solo se envían al
anfitrión en `WAITING`/`MATCH_RESULTS`. El servidor valida configuración,
equipos no vacíos y pool mínimo antes de crear la partida.

Las conexiones WebSocket deben usar la Hibernation API
(`ctx.acceptWebSocket`, `webSocketMessage`, `webSocketClose`,
`webSocketError`). No usar `server.accept()`: mantiene el objeto activo y
factura duración durante toda la conexión. El latido de transporte usa
`setWebSocketAutoResponse` con los frames `ping`/`pong`: el runtime
responde sin despertar al Durable Object, así que la conexión sobrevive a
la hibernación sin coste de duración. La presencia se calcula con
`ctx.getWebSockets()`, no con la columna `members.connected`.

### 3.4 D1

Responsable de información persistente entre partidas: - Perfiles. -
Estadísticas. - Partidas finalizadas. - Participantes y resultados. -
Ranking. - Catálogo de palabras generales. - Catálogo de avatares, si se
administra desde base de datos.

D1 no se utilizará para retransmitir cada trazo ni para almacenar el
estado efímero de cada mensaje.

## 4. Organización de código propuesta

``` text
draw-and-guess/
├── public/
│   ├── avatars/
│   ├── sounds/
│   └── favicon.svg
├── src/
│   ├── app/
│   ├── components/
│   │   ├── common/
│   │   ├── players/
│   │   ├── rooms/
│   │   ├── drawing/
│   │   ├── chat/
│   │   └── leaderboard/
│   ├── pages/
│   │   ├── Home/
│   │   ├── CreateRoom/
│   │   ├── JoinRoom/
│   │   ├── Lobby/
│   │   ├── Game/
│   │   ├── Results/
│   │   └── Ranking/
│   ├── features/
│   │   ├── authentication/
│   │   ├── profiles/
│   │   ├── rooms/
│   │   ├── drawing/
│   │   ├── chat/
│   │   ├── teams/
│   │   ├── scoring/
│   │   └── words/
│   ├── hooks/
│   ├── services/
│   ├── stores/
│   ├── styles/
│   ├── types/
│   └── utils/
├── shared/
│   ├── avatars.ts
│   ├── canvas.ts
│   ├── profile.ts
│   ├── room-code.ts
│   └── room-protocol.ts
├── worker/
│   ├── index.ts
│   ├── http.ts
│   ├── api/
│   │   ├── session.ts
│   │   ├── rooms.ts
│   │   └── rate-limit.ts
│   ├── auth/
│   │   ├── session.ts
│   │   └── current-player.ts
│   ├── durable-objects/
│   │   └── GameRoom.ts
│   ├── game-engine/
│   ├── services/
│   └── utils/
├── migrations/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── multiplayer/
├── docs/
├── package.json
├── tsconfig.json
├── vite.config.ts
├── wrangler.jsonc
├── worker-configuration.d.ts
├── AGENTS.md
└── README.md
```

La estructura podrá evolucionar si el código lo justifica. No crear
carpetas vacías o abstracciones sin uso.

## 5. Identidad y autenticación de invitado

No utilizar el nombre visible como identificador.

**Implementado en la Fase 1:**

1. El invitado elige nombre y avatar en el cliente.
2. `POST /api/session` valida el perfil en el Worker.
3. El Worker genera el `playerId` definitivo con `crypto.randomUUID()` y
   lo guarda en D1 (`players`).
4. El Worker emite una cookie `dng_session` `HttpOnly`, `SameSite=Lax`,
   `Path=/`, `Secure` sobre HTTPS y 30 días de vigencia. El valor es
   `v1.payload.signature`: carga en base64url y HMAC-SHA256 con
   `SESSION_SIGNING_SECRET`.
5. Cada petición y cada upgrade WebSocket verifican la firma y la
   caducidad; el Worker carga el perfil desde D1 y reenvía
   `x-player-id`, `x-player-name` y `x-player-avatar` al Durable Object.
6. Las acciones se autorizan a partir de esa identidad verificada, nunca
   de un `playerId` libre enviado en el cuerpo del mensaje.

El UUID del cliente no se acepta como identidad. La cookie es recuperable
solo en el mismo navegador; no es una cuenta universal. El token no se
registra en logs ni se expone a JavaScript de la página.

La firma usa Web Crypto (`crypto.subtle`) del runtime de Workers, sin
dependencias criptográficas externas. Rotar `SESSION_SIGNING_SECRET`
invalida todas las sesiones emitidas.

## 6. Modelo de sala

Cada sala tendrá: - `roomId`: identificador interno aleatorio. -
`roomCode`: código de invitación. - `hostPlayerId`. - `status`. -
`settings`. - `players`. - `teams` opcional. - `matchState`. -
`createdAt`, `lastActivityAt`. - `expiresAt` o política de expiración.

El código público no será la clave primaria ni una credencial de
autorización. Debe tener entropía suficiente, evitar colisiones y
limitar intentos de adivinanza.

## 7. Estados del juego

Estados implementados en las fases 3 y 4: - `WAITING` - `WORD_SELECTION` -
`DRAWING` - `ROUND_RESULTS` - `MATCH_RESULTS` - `CLOSED`

Estados conceptuales reservados para fases posteriores: `STARTING`,
`NEXT_TURN`, `FINISHED` y `CANCELLED`. La Fase 4 reutiliza los estados de
la Fase 3: `WAITING` cubre la espera, la configuración de equipos y la
revancha; `ROUND_RESULTS` encadena turnos y `MATCH_RESULTS` presenta el
marcador individual y de equipos.

Todas las transiciones pasan por una función central del motor de juego.
Cada transición valida estado actual, permisos y condiciones.

## 8. Tiempo y temporizadores

El servidor es autoritativo: - Guardar `phaseEndsAt` como timestamp UTC
en milisegundos. - El cliente calcula el contador visual a partir de
`phaseEndsAt`. - El cliente nunca determina el final real. - Usar
Durable Object Alarms para transiciones que deban ocurrir aunque no
llegue un mensaje. - Al reconectar, enviar el estado actual y
`phaseEndsAt`. - Validar que un evento tardío pertenece a la fase
actual.

No depender de `setInterval` del navegador para reglas del juego.

## 9. Diseño de dibujo y sincronización

### 9.1 Coordenadas

Definir un lienzo lógico fijo, por ejemplo 1000 × 600 unidades. El
cliente transforma coordenadas físicas a coordenadas
normalizadas/lógicas. El servidor y los demás clientes reproducen en el
mismo espacio lógico.

**Implementado:** el lienzo lógico es exactamente 1000 × 600. El cliente
usa `mapPointerToCanvas` con el rectángulo visible y el servidor valida
los límites antes de aceptar el trazo. El canvas usa
`touch-action: none` para funcionar con puntero y táctil.

### 9.2 Evento de trazo

**Implementado en la Fase 2.** El cliente envía `DRAW_STROKE` con un
objeto `stroke` que contiene `strokeId`, `tool` (`pen`/`eraser`), color,
ancho y puntos. No envía `sequence` ni `completed`; el servidor asigna la
secuencia y difunde `DRAW_EVENT` a todos, incluido el emisor.

No se aceptan estilos arbitrarios ni valores fuera de rango. Límites
actuales: 256 puntos por lote, 8 KiB por mensaje de dibujo (1 KiB para el
resto), ancho entero 1–32, color `#rrggbb` y puntos finitos dentro de
1000 × 600. Cada trazo se valida y se persiste como un lote en SQLite del
DO, no punto a punto en D1.

### 9.3 Optimización

-   El cliente agrupa puntos cada ~80 ms o al alcanzar 256 puntos.
-   Se envían solo deltas, nunca imágenes completas.
-   No se usa compresión; los lotes actuales son pequeños.
-   Cada lote recibe una secuencia incremental por sala.
-   Al conectar se envían `ROOM_SNAPSHOT` y después `CANVAS_SNAPSHOT`.
-   Si el cliente detecta un hueco de secuencia, pide `CANVAS_REQUEST`.
-   El rate limit de dibujo es 150 mensajes/10 s por jugador.
-   No se registra cada punto en D1 ni en logs.
-   El histórico del lienzo se limita a 1200 trazos y el snapshot a
     512 KiB.

### 9.4 Deshacer

La opción más sencilla y segura para la primera versión es permitir
deshacer el último trazo completo del dibujante activo. El servidor
conserva una pila limitada de trazos de la ronda. El borrador puede
implementarse como un trazo con composición de borrado o como un evento
de herramienta, según la estrategia Canvas elegida. La limpieza total
siempre será un evento validado por servidor.

## 10. Seguridad

-   Autorización por identidad verificada.
-   Comprobación de pertenencia a sala en cada evento.
-   Solo el dibujante activo puede emitir trazos.
-   Solo el anfitrión puede cambiar configuración del lobby.
-   Palabra secreta solo al dibujante.
-   No confiar en puntos, aciertos ni tiempos del cliente.
-   Validar tamaño y esquema de cada mensaje.
-   Rate limiting por conexión y jugador.
-   Límite de longitud de chat y nombre.
-   Sanitizar contenido mostrado; renderizar texto, no HTML arbitrario.
-   SPA y API en el mismo origen: no se necesitan cabeceras CORS. No
    abrir `Access-Control-Allow-Origin: *`.
-   Secretos fuera del repositorio.
-   No incluir tokens ni palabras secretas en logs.
-   Códigos de sala con intentos limitados y respuestas de error que no
    faciliten enumeración.

## 11. Reconexión y recuperación

-   Mantener `playerId` y credencial local.
-   Al reconectar, validar que el jugador pertenece a la sala.
-   Reasociar la conexión al miembro existente, no crear duplicado.
-   Enviar snapshot público filtrado por rol.
-   **Fase 2:** tras `ROOM_SNAPSHOT`, enviar `CANVAS_SNAPSHOT` solo al
    socket nuevo con la secuencia y los trazos confirmados. El cliente
    reconstruye el lienzo y pide `CANVAS_REQUEST` si detecta un hueco.
-   Si el jugador era dibujante, aplicar una política explícita:
    permitir reconexión dentro de una ventana breve o cerrar el turno.
-   Mantener una ventana inicial sugerida de 30 segundos.
-   No pausar el temporizador global por la desconexión de un jugador.
-   Si el anfitrión desaparece definitivamente, transferir el rol al
    participante conectado con mayor antigüedad, salvo que la sala se
    cierre.

**Implementado (2026-12-07).** La presencia se deriva de los sockets
vivos (`ctx.getWebSockets()`): un jugador con varias pestañas sigue
presente hasta cerrar la última. Los sockets cuyo cierre ya se procesa se
excluyen de los snapshots difundidos en ese instante. El cliente envía un
latido `ping` cada 15 s y espera `pong`; si pasan 40 s sin respuesta,
cierra el socket y reconecta con espera exponencial (1–10 s, máximo 8
intentos). El cierre o error de un socket anterior no altera al vigente.
La gracia del anfitrión sigue siendo de 60 s: reconectar antes la cancela
y conserva el rol; tras vencer, se transfiere al conectado más antiguo.
Tras cualquier reconexión se reenvían `ROOM_SNAPSHOT` y
`CANVAS_SNAPSHOT`, de modo que el lienzo y el rol se recuperan solos.

## 12. Persistencia y consistencia

-   El estado efímero de la sala vive en el Durable Object.
-   Persistir el estado mínimo necesario para recuperación.
-   Guardar una partida final mediante una operación idempotente.
-   Usar `matchId` único y restricción única en D1 para impedir
    duplicados.
-   Actualizar estadísticas en una transacción o flujo idempotente.
-   Las partidas canceladas no actualizan ranking.
-   Definir retención para partidas e historial.

## 13. Observabilidad

Registrar eventos técnicos sin datos secretos: - creación/cierre de
sala; - errores de conexión; - transiciones de estado; - fallos de
persistencia; - mensajes rechazados por esquema o frecuencia; - duración
y resultado de partidas.

No registrar texto completo del chat ni palabra secreta en logs
operativos por defecto.

## 14. Despliegue

Entornos: - `local`: Wrangler local, D1 local y pruebas. - `preview`:
entorno de validación separado, si la configuración disponible lo
permite. - `production`: Worker, Durable Object y D1 de producción.

No compartir datos de pruebas con producción. Mantener migraciones SQL
versionadas.

## 15. Plan de costos y límites

La arquitectura apunta a utilizar los planes gratuitos de Cloudflare,
pero no se garantiza operación gratuita ilimitada. Los límites,
condiciones y precios pueden cambiar.

Antes de publicar: - Revisar los límites vigentes de Workers, Durable
Objects y D1. - Configurar alertas y límites de gasto cuando la
cuenta/plan lo permita. - Medir mensajes WebSocket por jugador y por
minuto. - Medir duración activa de Durable Objects. - Medir filas
leídas/escritas de D1. - Definir comportamiento cuando se alcanza una
cuota: rechazar nuevas salas, informar al usuario y preservar datos. -
No habilitar un plan de pago sin aprobación explícita del propietario.

Fuentes oficiales consultadas el 4 de diciembre de 2026: - Workers
limits: https://developers.cloudflare.com/workers/platform/limits/ -
Durable Objects pricing:
https://developers.cloudflare.com/durable-objects/platform/pricing/ -
Durable Objects limits:
https://developers.cloudflare.com/durable-objects/platform/limits/ - D1
pricing: https://developers.cloudflare.com/d1/platform/pricing/ - D1
FAQ: https://developers.cloudflare.com/d1/reference/faq/

Las cuotas gratuitas publicadas incluyen, entre otras, límites diarios
de solicitudes y duración para Durable Objects y límites de filas
leídas/escritas y almacenamiento para D1. Revisar las páginas oficiales
antes de cada despliegue importante; no copiar cifras antiguas como
garantía contractual.

### 15.1 Límites gratuitos verificados (2026-12-04)

| Recurso | Límite del plan Free |
| --- | --- |
| Workers / DO requests | 100.000 / día |
| Duración de Durable Objects | 13.000 GB-s / día |
| DO lecturas SQLite | 5.000.000 filas / día |
| DO escrituras SQLite | 100.000 filas / día |
| DO almacenamiento | 5 GB |
| D1 lecturas | 5.000.000 filas / día |
| D1 escrituras | 100.000 filas / día |
| D1 almacenamiento | 5 GB |

Solo los Durable Objects con backend SQLite están disponibles en el
plan Free. Verificar de nuevo antes de cada despliegue.

## 16. Decisiones técnicas que requieren prueba de concepto

Antes de construir todo el producto, validar: 1. WebSocket con 12
clientes simultáneos en un Durable Object. 2. Hibernación de WebSocket y
manejo de eventos/alarmas. 3. Snapshot de Canvas y recuperación de
secuencia. 4. Persistencia idempotente en D1. 5. Carga de CPU con
mensajes de dibujo agrupados. 6. Comportamiento de reconexión del
dibujante. 7. Cuotas gratuitas reales de la cuenta Cloudflare utilizada.

**Estado (2026-12-06):** los puntos 1, 2, 3 y 6 están validados en local y
los puntos 1–3 también en el preview desplegado. En local: 12 clientes
simultáneos, difusión correcta, alarma y recuperación del lienzo por
snapshot tras reconectar, incluido el caso posterior a una limpieza, y
reconexión de participantes durante la partida con turnos y temporizador
autoritativos. En el preview: dos WebSockets permanecieron abiertos 89 s
mientras el Durable Object se evictaba y reanudaba tres veces
(`instanceId` distinto), con `clientCount` estable en 2, ecos y alarmas
funcionando tras cada evicción. La persistencia idempotente en D1, la
carga de CPU con dibujo intensivo y las cuotas reales siguen pendientes.

## 17. Entorno de desarrollo local

-   Un solo proceso: `npm run dev` (Vite + `@cloudflare/vite-plugin`)
    sirve la SPA y ejecuta el Worker, el Durable Object y D1 en
    `workerd` bajo `http://localhost:5173`.
-   `npm run build` genera `dist/client` y el Worker compilado; `npm run
    preview` lo ejecuta en `workerd` bajo `http://localhost:4173`.
-   `wrangler types` genera `worker-configuration.d.ts`; repetir tras
    cambiar los bindings de `wrangler.jsonc`.
-   El estado local de D1 y del Durable Object vive en `.wrangler/state/`
    y está ignorado por Git.
-   Las rutas de la Fase 1 son `/api/session`, `/api/avatars`,
    `/api/rooms` y `/api/rooms/:code(/ws)`. Requieren la cookie firmada;
    `/api/session` responde 503 si falta `SESSION_SIGNING_SECRET`.
-   La Fase 2 no añade rutas HTTP: el lienzo usa los mensajes
    `DRAW_STROKE`, `DRAW_CLEAR`, `CANVAS_REQUEST`, `DRAW_EVENT`,
    `CANVAS_CLEARED` y `CANVAS_SNAPSHOT` sobre el mismo WebSocket.
-   La Fase 3 tampoco añade rutas HTTP: la partida usa
    `HOST_START_MATCH`, `WORD_SELECT`, `CHAT_MESSAGE`, `ROOM_SNAPSHOT`
    con `game` y `CHAT_EVENT` sobre el mismo WebSocket. Los ajenos a una
    partida en curso se rechazan en el upgrade con `ROOM_IN_PROGRESS` y
    el cierre 4004.
-   `SESSION_SIGNING_SECRET` se define en `.dev.vars` para local y con
    `wrangler secret put` en Cloudflare. Nunca se versiona.
-   El `database_id` de D1 corresponde a la base remota
    `draw-and-guess-db` (región ENAM), migrada con `0001_init.sql` y
    `0002_profiles_and_rooms.sql` (`schema_version = 2`).
-   Para probar códigos de cierre WebSocket conviene `wrangler dev`
    sobre un build reciente; el proxy WebSocket de Vite no siempre
    propaga los cierres iniciados por el servidor.
-   En Windows, si PowerShell bloquea `npm.ps1`, usar `npm.cmd`.

### 17.1 Preview desplegado (temporal)

-   Worker `draw-and-guess-2511` en
    `https://draw-and-guess-2511.iasdnuevohorizonte2511.workers.dev`.
    El subdominio pertenece a la cuenta; el nombre del Worker lleva
    sufijo porque `draw-and-guess.workers.dev` estaba ocupado.
-   El preview ejecuta las Fases 1 y 2 desde el 2026-12-05. La D1 remota
    tiene aplicada `0002_profiles_and_rooms.sql` (`schema_version = 2`) y
    el Worker usa el secreto `SESSION_SIGNING_SECRET`; el antiguo
    `POC_ACCESS_KEY` fue eliminado. La Fase 2 no necesita migración D1.
-   La POC de la Fase 0 se retiró del código: ya no existen `/api/poc/*`
    ni `POC_ENABLED`. El DO de la Fase 1 conserva la Hibernation API y
    las alarmas para la expiración de salas y la transferencia de
    anfitrión.
-   Verificación del preview: sesión anónima 401, cookie `HttpOnly` y
    `Secure`, creación y búsqueda de sala, snapshot del lobby por
    WebSocket y rechazo de cookies falsas.
-   Verificación de la Fase 2 en el preview: 12/12 comprobaciones de
    lienzo (snapshots, permisos, límites, secuencia, limpieza y
    reconexión).

No asumir que el diseño es correcto hasta superar estas pruebas.
