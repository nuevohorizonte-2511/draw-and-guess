# Draw & Guess --- Modelo de datos y protocolo en tiempo real

**Versión:** 1.3\
**Fecha:** 6 de diciembre de 2026\
**Estado:** Contrato del lobby (Fase 1), del lienzo (Fase 2) y de la partida
individual (Fase 3) implementado. Los mensajes de partida conceptuales que no
se listan como implementados siguen siendo propuestas para fases posteriores.

## 1. Convenciones

-   Todos los mensajes llevan `type` y `version`.
-   Los timestamps se expresan en UTC, milisegundos desde Unix epoch.
-   Los identificadores internos son opacos y no contienen datos
    personales.
-   Los mensajes entrantes se validan con esquemas en servidor.
-   Los ejemplos son contratos conceptuales; OpenCode debe convertirlos
    en tipos TypeScript y validadores reales.
-   Nunca enviar la palabra secreta a participantes que adivinan.

## 2. Modelo persistente D1

### 2.1 `players` (implementado, `schema_version = 2`)

  Campo          Tipo      Regla
  -------------- --------- --------------------
  id             TEXT      PK, UUID generado por el Worker
  display_name   TEXT      2--20 caracteres normalizados
  avatar_id      TEXT      catálogo permitido
  created_at     INTEGER   UTC ms
  updated_at     INTEGER   UTC ms
  status         TEXT      active/blocked

No guardar credenciales de sesión en texto plano. La cookie solo contiene un
`playerId` firmado; el perfil se resuelve contra esta tabla.

### 2.2 `rooms` (implementado, `schema_version = 2`)

  Campo             Tipo      Regla
  ----------------- --------- -------------------------
  id                TEXT      PK, UUID interno
  code              TEXT      UNIQUE, 6 caracteres
  host_player_id    TEXT      FK `players(id)`
  status            TEXT      open/closed
  created_at        INTEGER   UTC ms
  last_activity_at  INTEGER   UTC ms
  closed_at         INTEGER   UTC ms nullable

El código público no es la clave primaria ni una credencial: solo permite
resolver la sala. El estado de los miembros vive en el Durable Object.

### 2.3 `player_stats`

  Campo             Tipo      Regla
  ----------------- --------- -----------
  player_id         TEXT      PK/FK
  games_played      INTEGER   default 0
  wins              INTEGER   default 0
  total_points      INTEGER   default 0
  correct_guesses   INTEGER   default 0
  guess_attempts    INTEGER   default 0
  drawings          INTEGER   default 0
  best_streak       INTEGER   default 0
  updated_at        INTEGER   UTC ms

### 2.4 `matches`

  Campo           Tipo      Regla
  --------------- --------- ---------------------
  id              TEXT      PK
  mode            TEXT      individual/teams
  rounds          INTEGER   \> 0
  player_count    INTEGER   rango aceptado
  started_at      INTEGER   UTC ms
  ended_at        INTEGER   UTC ms
  status          TEXT      completed/cancelled
  rules_version   TEXT      versión de reglas

### 2.5 `match_players`

  Campo             Tipo            Regla
  ----------------- --------------- --------
  match_id          TEXT            FK
  player_id         TEXT            FK
  final_points      INTEGER         \>= 0
  team_id           TEXT nullable   equipo
  correct_guesses   INTEGER         \>= 0
  drawings          INTEGER         \>= 0
  placement         INTEGER         \>= 1

Clave primaria compuesta: `(match_id, player_id)`.

### 2.6 `word_categories`

-   `id` TEXT PK
-   `name` TEXT
-   `is_active` INTEGER
-   `sort_order` INTEGER

### 2.7 `default_words`

-   `id` TEXT PK
-   `category_id` TEXT FK
-   `word` TEXT
-   `normalized_word` TEXT
-   `difficulty` TEXT
-   `aliases_json` TEXT nullable
-   `is_active` INTEGER

No exponer el banco completo al cliente si no es necesario.

### 2.8 Índices sugeridos

-   `player_stats(total_points DESC)`
-   `player_stats(wins DESC)`
-   `matches(ended_at DESC)`
-   `match_players(player_id, match_id)`
-   `default_words(category_id, difficulty, is_active)`

El ranking debe usar índices y consultas paginadas; evitar cargar toda
la tabla.

### 2.9 Sesión HTTP y autenticación (Fase 1)

Rutas implementadas:

| Método | Ruta | Respuesta |
| --- | --- | --- |
| `GET` | `/api/health` | `{ ok, schemaVersion, serverTime }` |
| `GET` | `/api/avatars` | catálogo de avatares |
| `GET` | `/api/session` | perfil de la cookie, o 401 |
| `POST` | `/api/session` | crea/actualiza perfil y emite cookie |
| `POST` | `/api/rooms` | crea sala y devuelve `{ room: { id, code } }` |
| `GET` | `/api/rooms/:code` | estado público de la sala y `canJoin` |
| `GET` | `/api/rooms/:code/ws` | upgrade WebSocket al Durable Object |

La sesión es una cookie `dng_session` con formato `v1.payload.signature`:

- `payload`: `{ v, playerId, issuedAt, expiresAt }` en base64url.
- `signature`: HMAC-SHA256 con `SESSION_SIGNING_SECRET`.
- Atributos: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` sobre HTTPS y
  30 días de vigencia.
- El Worker verifica la firma y la caducidad, carga el jugador desde D1 y
  reenvía `x-player-id`, `x-player-name` (URL-encoded) y `x-player-avatar`
  al Durable Object.

El cliente nunca decide su `playerId`. Los rate limits son por IP y por
isolate: 10 escrituras de sesión/min, 5 creaciones de sala/min, 30
consultas/min y 60 upgrades WebSocket/min.

## 3. Estado de sala en Durable Object

Modelo conceptual:

``` ts
type RoomStatus =
  | "WAITING"
  | "WORD_SELECTION"
  | "DRAWING"
  | "ROUND_RESULTS"
  | "MATCH_RESULTS"
  | "CLOSED";

interface RoomState {
  roomId: string;
  roomCode: string;
  hostPlayerId: string;
  status: RoomStatus;
  settings: RoomSettings;
  players: RoomPlayer[];
  teams: Team[];
  roundNumber: number;
  turnIndex: number;
  phaseEndsAt: number | null;
  currentDrawerId: string | null;
  secretWordId: string | null;
  secretWord: string | null; // SOLO servidor
  acceptedAnswers: string[];
  correctPlayerIds: string[];
  scores: Record<string, number>;
  drawingSequence: number;
  createdAt: number;
  lastActivityAt: number;
}
```

La interfaz de estado público no debe serializar directamente
`RoomState`. Crear DTOs distintos para dibujante, adivinador y
anfitrión.

**Fase 1 implementada.** El Durable Object guarda en SQLite dos tablas
internas: `lobby` (una fila con código, anfitrión, estado, capacidad y
fechas de gracia/expiración) y `members` (jugador, nombre, avatar,
`joined_at`, `connected` y `last_seen_at`). La capacidad es 12 y cada
jugador se identifica por el `playerId` derivado de la cookie.

La presencia real se deriva de los WebSockets aceptados por el Durable
Object, no de la columna `members.connected`. Esa columna es una caché:
un jugador sigue conectado mientras tenga al menos un socket vivo, aunque
el cierre de una pestaña anterior llegue después de abrir otra. Los
sockets cuyo cierre ya se está procesando se excluyen de los snapshots que
se difunden en ese mismo instante.

**Fase 2 implementada.** El lienzo se guarda en el mismo SQLite del
Durable Object, sin migración D1:

- `canvas_state`: una fila con la secuencia global del lienzo.
- `canvas_strokes`: un registro por lote aceptado, con `sequence` como
  clave primaria, `stroke_id`, `tool`, `color`, `width` y `points` como
  JSON.

Se conservan como máximo 1200 trazos recientes (`CANVAS_MAX_STROKES`). Al
limpiar se vacía la tabla y se incrementa la secuencia; al cerrar la sala
se vacía el lienzo. No se escribe cada punto en D1 ni se conserva el
lienzo entre salas.

**Fase 3 implementada.** La partida individual vive también en el SQLite
del Durable Object, sin migración D1:

- `game`: una fila con `phase`, `round`, `total_turns`, `rounds`, `turn`,
  `turn_seconds`, `drawer_id`, `word`, `category`, `options_json`,
  `phase_ends_at`, `revealed_json`, `correct_json`, `round_result_json`,
  `winner_ids_json`, `used_words_json` y `started_at`. `word` y
  `options_json` son secretos del servidor. `used_words_json` guarda las
  palabras normalizadas ya elegidas para dibujar en la partida.
- `game_players`: participantes con `player_id`, `position`, `points` y
  `correct_guesses`, fijados al iniciar la partida.

El estado de sala coincide con la fase activa (`WORD_SELECTION`,
`DRAWING`, `ROUND_RESULTS`, `MATCH_RESULTS`). El servidor usa alarmas del
Durable Object para seleccionar palabra, revelar pistas, cerrar el turno
y avanzar de ronda aunque ningún cliente actúe. Los resultados de partida
son efímeros en el DO; su persistencia en D1 se difiere a la Fase 5.

**Fase 4 implementada.** Se amplía el SQLite del Durable Object, sin
migración D1:

- `members.team_id`: equipo asignado en el lobby (`A`, `B` o `NULL`).
- `game.mode`, `game.categories_json`, `game.difficulty` y
  `game.custom_word_mode`: configuración validada al iniciar.
- `game_players.team_id`: equipo fijado para cada participante al iniciar.
- `room_words`: palabras propias de la sala con `id`, `word`, `normalized`
  (único en la sala) y `created_at`. Se borran al cerrar la sala y nunca se
  comparten entre salas.

Los Durable Objects creados antes de esta fase se migran con
`ensureColumn` al abrirse. Las palabras de sala solo se entregan al
anfitrión en `WAITING` o `MATCH_RESULTS`, nunca a invitados ni durante la
partida.

**Ajustes de partida (2026-12-08).** Se añade `game.used_words_json`
(`TEXT NOT NULL DEFAULT '[]'`) con `ensureColumn` para los Durable Objects
existentes. Guarda las palabras normalizadas ya elegidas para dibujar y se
reinicia al empezar una partida o al reciclar un pool agotado. No cambia
el contrato de `GameView` ni requiere migración D1.

## 4. Mensajes cliente → servidor

Todos los mensajes deben incluir `type`, `version` y un `requestId`
cuando se necesite correlación.

### 4.0 Mensajes implementados (Fases 1, 2, 3 y 4)

``` json
{ "type": "PING", "version": 1 }
{ "type": "LEAVE_ROOM", "version": 1 }
{ "type": "HOST_KICK_PLAYER", "version": 1, "requestId": "req_130", "targetPlayerId": "uuid" }
{ "type": "HOST_START_MATCH", "version": 1, "requestId": "req_200", "settings": { "rounds": 3, "turnSeconds": 80, "mode": "teams", "categories": ["Animales"], "difficulty": "any", "customWordMode": "mixed" } }
{ "type": "HOST_SET_TEAM", "version": 1, "requestId": "req_202", "targetPlayerId": "uuid", "teamId": "A" }
{ "type": "HOST_AUTO_ASSIGN_TEAMS", "version": 1, "requestId": "req_203" }
{ "type": "CUSTOM_WORDS_ADD", "version": 1, "requestId": "req_204", "words": ["Dragón Azul", "Nave espacial"] }
{ "type": "CUSTOM_WORDS_REMOVE", "version": 1, "requestId": "req_205", "wordId": 7 }
{ "type": "WORD_SELECT", "version": 1, "requestId": "req_201", "wordOptionId": "opt_2" }
{ "type": "CHAT_MESSAGE", "version": 1, "text": "jirafa" }
{
  "type": "DRAW_STROKE",
  "version": 1,
  "stroke": {
    "strokeId": "stroke_001",
    "tool": "pen",
    "color": "#1b2433",
    "width": 4,
    "points": [
      { "x": 120.5, "y": 90.2 },
      { "x": 123.1, "y": 92.7 }
    ]
  }
}
{ "type": "DRAW_CLEAR", "version": 1, "requestId": "req_126" }
{ "type": "CANVAS_REQUEST", "version": 1 }
```

- `PING`: responde `PONG` con `serverTime`.
- `LEAVE_ROOM`: elimina al jugador del miembro y cierra sus sockets con
  código 1000. Durante la partida conserva al jugador como desconectado
  para permitir la reconexión y no romper el orden de turnos.
- `HOST_KICK_PLAYER`: solo el anfitrión puede ejecutarlo, únicamente en
  `WAITING`. El objetivo debe seguir en la sala y no puede ser el propio
  anfitrión.
- `HOST_START_MATCH`: solo el anfitrión. Acepta `rounds` en `1 | 3 | 5 |
  7`, `turnSeconds` en `30 | 60 | 80 | 100`, `mode` en `individual |
  teams`, `categories` como lista sin duplicados de categorías conocidas,
  `difficulty` en `any | easy | medium | hard` y `customWordMode` en `off |
  only | mixed`. Los campos omitidos usan los valores por defecto (`3`,
  `80`, `individual`, `[]`, `any`, `off`); un `null` explícito se rechaza.
  Exige al menos dos jugadores conectados y solo se admite en `WAITING` o
  `MATCH_RESULTS` (revancha). Los participantes son los miembros conectados
  en ese momento.
- `HOST_SET_TEAM`: solo el anfitrión en `WAITING` o `MATCH_RESULTS`.
  `teamId` es `A`, `B` o `null` para dejar al jugador sin equipo.
- `HOST_AUTO_ASSIGN_TEAMS`: solo el anfitrión en `WAITING` o
  `MATCH_RESULTS`. Reparte a los conectados alternando equipos y
  equilibrando cuando es posible.
- `CUSTOM_WORDS_ADD`: solo el anfitrión en `WAITING` o `MATCH_RESULTS`.
  Acepta entre 1 y 50 palabras por mensaje; el servidor recorta, normaliza
  y rechaza duplicados con `DUPLICATE_WORD`. El límite es de 100 palabras
  por sala (`WORD_LIMIT_REACHED`).
- `CUSTOM_WORDS_REMOVE`: solo el anfitrión en `WAITING` o
  `MATCH_RESULTS`. `wordId` debe ser un entero positivo de la sala.
- `WORD_SELECT`: solo el dibujante durante `WORD_SELECTION`. El
  `wordOptionId` debe ser una de las tres opciones entregadas.
- `CHAT_MESSAGE`: texto de 1 a 200 caracteres. Durante `DRAWING`, los
  adivinadores compiten como respuestas; el dibujante y quien ya acertó
  solo chatean.
- `DRAW_STROKE`: solo el dibujante del turno. El `stroke` va anidado y no
  incluye `sequence`: el servidor asigna la secuencia definitiva y
  responde con `DRAW_EVENT`. `tool` es `pen` o `eraser`; `color` debe ser
  `#rrggbb` en minúsculas; `width` es un entero de 1 a 32; `strokeId` usa
  de 1 a 64 caracteres `A-Z`, `a-z`, `0-9`, `_` o `-`.
- `DRAW_CLEAR`: solo el dibujante puede ejecutarlo. Vacía el lienzo,
  incrementa la secuencia y difunde `CANVAS_CLEARED`.
- `CANVAS_REQUEST`: pide un `CANVAS_SNAPSHOT` al servidor. El cliente lo
  usa al detectar un hueco de secuencia.

Durante `WAITING` el dibujante es el anfitrión (lienzo de práctica);
durante `DRAWING` es el dibujante del turno. El resto de fases rechaza
trazos con `BAD_STATE`.

Límites y validación del servidor:

- Mensaje máximo absoluto: 8 KiB (`ROOM_MAX_MESSAGE_BYTES`).
- Mensajes que no son `DRAW_STROKE` ni `CUSTOM_WORDS_ADD`: 1 KiB
  (`ROOM_MAX_LOBBY_MESSAGE_BYTES`).
- Máximo 256 puntos por lote (`CANVAS_MAX_POINTS_PER_BATCH`).
- Puntos finitos dentro de 0–1000 en X y 0–600 en Y.
- Rate limit: 150 mensajes de dibujo y 30 mensajes generales por jugador
  cada 10 s. Los mensajes inválidos consumen la cuota general.
- Los trazos se guardan por lote en el Durable Object, nunca en D1.
- Palabras de sala: 2–40 letras, sin HTML, dígitos ni caracteres de
  control; máximo 50 por mensaje y 100 por sala.

El servidor valida JSON, tamaño, `version: 1` y el esquema antes de
actuar. Los mensajes 4.1–4.10 describen el resto del contrato previsto
para las fases de partida; `DRAW_STROKE` y `DRAW_CLEAR` ya están
implementados con el esquema de esta sección.

### 4.1 `CHAT_MESSAGE`

``` json
{
  "type": "CHAT_MESSAGE",
  "version": 1,
  "requestId": "req_123",
  "text": "¿Es un animal?"
}
```

### 4.2 `GUESS_SUBMIT`

``` json
{
  "type": "GUESS_SUBMIT",
  "version": 1,
  "requestId": "req_124",
  "text": "jirafa"
}
```

El cliente no envía `isCorrect`, `points` ni `playerId` como autoridad.

### 4.3 `DRAW_STROKE`

Implementado en la Fase 2 con el esquema de la sección 4.0. El cliente no
envía `sequence` ni `completed`; el servidor asigna la secuencia y emite
un `DRAW_EVENT` por cada lote aceptado. Se valida: - solo dibujante
activo; - sala en `WAITING` durante la Fase 2; - color hexadecimal; -
ancho dentro del rango; - puntos finitos dentro del lienzo lógico; -
máximo de puntos por mensaje; - máximo de bytes; - frecuencia por
conexión.

### 4.4 `DRAW_UNDO`

``` json
{
  "type": "DRAW_UNDO",
  "version": 1,
  "requestId": "req_125"
}
```

### 4.5 `DRAW_CLEAR`

Implementado en la Fase 2 con `requestId?`. Solo el dibujante puede
ejecutarlo; el servidor vacía la tabla de trazos, incrementa la secuencia
y difunde `CANVAS_CLEARED`.

``` json
{
  "type": "DRAW_CLEAR",
  "version": 1,
  "requestId": "req_126"
}
```

### 4.6 `WORD_SELECT`

``` json
{
  "type": "WORD_SELECT",
  "version": 1,
  "requestId": "req_127",
  "wordOptionId": "option_2"
}
```

Solo el dibujante puede enviar esta acción durante `WORD_SELECTION`.

### 4.7 `HOST_UPDATE_SETTINGS`

``` json
{
  "type": "HOST_UPDATE_SETTINGS",
  "version": 1,
  "requestId": "req_128",
  "settings": {
    "rounds": 5,
    "turnDurationSeconds": 80,
    "mode": "teams",
    "difficulty": "normal"
  }
}
```

El servidor aplica una lista blanca de propiedades y rangos.

### 4.8 `HOST_START_MATCH`

``` json
{
  "type": "HOST_START_MATCH",
  "version": 1,
  "requestId": "req_129",
  "settings": {
    "rounds": 3,
    "turnSeconds": 80,
    "mode": "teams",
    "categories": ["Animales", "Comida"],
    "difficulty": "any",
    "customWordMode": "mixed"
  }
}
```

Solo el anfitrión. El servidor valida la lista blanca completa, los
equipos y el pool de palabras antes de crear la partida. Si en modo
equipos falta un equipo con jugadores conectados responde
`TEAMS_REQUIRED`; si no hay ninguna palabra disponible responde
`WORD_POOL_TOO_SMALL`. Con una o dos palabras disponibles la partida
puede iniciar y se ofrecen solo esas opciones.

### 4.8.1 `HOST_SET_TEAM`

``` json
{
  "type": "HOST_SET_TEAM",
  "version": 1,
  "requestId": "req_131",
  "targetPlayerId": "player_abc",
  "teamId": "A"
}
```

Solo el anfitrión en `WAITING` o `MATCH_RESULTS`. `teamId` puede ser
`"A"`, `"B"` o `null`.

### 4.8.2 `HOST_AUTO_ASSIGN_TEAMS`

``` json
{ "type": "HOST_AUTO_ASSIGN_TEAMS", "version": 1, "requestId": "req_132" }
```

Solo el anfitrión en `WAITING` o `MATCH_RESULTS`. Equilibra a los
jugadores conectados alternando equipos.

### 4.8.3 `CUSTOM_WORDS_ADD` / `CUSTOM_WORDS_REMOVE`

``` json
{ "type": "CUSTOM_WORDS_ADD", "version": 1, "requestId": "req_133", "words": ["Dragón Azul", "Nave espacial"] }
{ "type": "CUSTOM_WORDS_REMOVE", "version": 1, "requestId": "req_134", "wordId": 7 }
```

Solo el anfitrión en `WAITING` o `MATCH_RESULTS`. Cada palabra se valida
en el borde y se normaliza antes de comprobar duplicados. El mensaje de
importación puede llegar hasta 8 KiB.

### 4.9 `HOST_KICK_PLAYER`

``` json
{
  "type": "HOST_KICK_PLAYER",
  "version": 1,
  "requestId": "req_130",
  "targetPlayerId": "player_abc"
}
```

### 4.10 `PING`

``` json
{
  "type": "PING",
  "version": 1,
  "clientTime": 1796380000000
}
```

Además del `PING` JSON, el cliente mantiene un latido de transporte con
un frame de texto plano `ping`. El Durable Object lo configura con
`setWebSocketAutoResponse` y el runtime responde `pong` sin despertar al
objeto, por lo que la conexión sigue viva durante la hibernación. El
latido se envía cada 15 s; si no llega ninguna respuesta en 40 s, el
cliente cierra el socket y reconecta.

## 5. Mensajes servidor → cliente

### 5.0 Mensajes implementados (Fases 1, 2, 3 y 4)

- `ROOM_SNAPSHOT`: `{ code, status, capacity, you: { playerId, isHost,
  canDraw }, drawerId, game, players, customWords, serverTime }`. Se envía
  al conectar, al cambiar la presencia, al transferir el anfitrión y en
  cada transición de la partida. `game` es `null` fuera de la partida o un
  `GameView` filtrado por rol (ver 5.16). `customWords` solo contiene datos
  para el anfitrión en `WAITING` o `MATCH_RESULTS`; en el resto de casos es
  un arreglo vacío.
- `PLAYER_JOINED`: `{ player, players }` para el resto del lobby.
- `PLAYER_LEFT`: `{ playerId, reason: "left" | "disconnected" | "kicked",
  players }`. `disconnected` se emite solo cuando el jugador se queda sin
  ningún socket vivo; el cierre de una pestaña antigua no lo dispara.
- `HOST_CHANGED`: `{ hostPlayerId, players }` tras la gracia de 60 s. Si
  el anfitrión vuelve a conectar antes de que venza, la gracia se cancela
  y conserva el rol.
- `ROOM_CLOSED`: `{ reason: "expired" | "closed_by_host" }`.
- `DRAW_EVENT`: `{ stroke }`, donde `stroke` es el trazo validado con la
  `sequence` asignada por el servidor. Se difunde a todos, incluido el
  emisor, para que la secuencia sea idéntica en todos los clientes.
- `CANVAS_CLEARED`: `{ sequence }`. Confirma la limpieza y avanza la
  secuencia.
- `CANVAS_SNAPSHOT`: `{ drawerId, sequence, strokes }`. Se envía solo al
  socket nuevo, después de `ROOM_SNAPSHOT`, o como respuesta a
  `CANVAS_REQUEST`. `strokes` contiene los trazos confirmados en orden.
  Si el historial acumulado supera el presupuesto de 512 KiB, se envían
  los trazos más recientes.
- `CHAT_EVENT`: `{ message: { id, playerId, displayName, text, kind, at } }`.
  `kind` es `chat`, `guess`, `correct` o `system`. El servidor decide el
  `kind`; el cliente nunca envía aciertos ni puntuaciones.
- `PONG`: `{ serverTime }`.
- `ERROR`: `{ code, message, requestId? }` con códigos estables
  (`BAD_JSON`, `BAD_MESSAGE`, `UNSUPPORTED_VERSION`, `MESSAGE_TOO_LARGE`,
  `RATE_LIMITED`, `FORBIDDEN`, `PLAYER_NOT_FOUND`, `BAD_STATE`,
  `NOT_ENOUGH_PLAYERS`, `ROOM_IN_PROGRESS`, `TEAMS_REQUIRED`,
  `WORD_POOL_TOO_SMALL`, `DUPLICATE_WORD`, `WORD_LIMIT_REACHED`, etc.).

Cada `RoomPlayerView` es `{ id, displayName, avatarId, isHost, connected,
teamId }`, donde `teamId` es `"A"`, `"B"` o `null`. Los mensajes 5.1–5.15
siguientes describen el contrato conceptual de partida. Las fases 3 y 4 no
usan mensajes separados `WORD_OPTIONS`, `WORD_MASK`, `GUESS_RESULT`,
`SCORE_UPDATE`, `TIMER_SYNC`, `ROUND_RESULT` ni `MATCH_RESULT`: todo el
estado público de la partida viaja en `ROOM_SNAPSHOT.game` (5.16), y los
eventos de chat/acierto en `CHAT_EVENT`. `DRAW_EVENT` (5.7) mantiene el
esquema de la Fase 2.

Códigos de cierre WebSocket:

| Código | Motivo |
| --- | --- |
| 1000 | salida voluntaria o cierre normal |
| 4000 | sala no encontrada |
| 4001 | expulsado por el anfitrión |
| 4002 | sala completa |
| 4003 | sala cerrada |
| 4004 | partida en curso; solo pueden reconectarse los participantes |
| 4401 | sesión no autorizada |
| 4500 | error interno |

Cuando el upgrade se rechaza con 4002/4003/4004, el servidor envía
además un `ERROR` estable (`ROOM_FULL`, `ROOM_CLOSED`, `ROOM_IN_PROGRESS`)
antes del cierre. Así el cliente conoce el motivo aunque el cierre tarde
en propagarse.

### 5.1 `ROOM_SNAPSHOT`

Estado inicial filtrado por rol. No incluir secretos en la respuesta
pública.

### 5.2 `PLAYER_JOINED` / `PLAYER_LEFT`

Notifican cambios de participantes.

### 5.3 `ROOM_SETTINGS_UPDATED`

Publica configuración validada.

### 5.4 `MATCH_STARTED`

Publica identificador de partida, reglas públicas y orden de turnos si
corresponde.

### 5.5 `WORD_OPTIONS`

Solo para el dibujante:

``` json
{
  "type": "WORD_OPTIONS",
  "version": 1,
  "options": [
    { "id": "option_1", "label": "jirafa" },
    { "id": "option_2", "label": "tortuga" },
    { "id": "option_3", "label": "delfín" }
  ],
  "selectionEndsAt": 1796380060000
}
```

### 5.6 `WORD_MASK`

Para los adivinadores:

``` json
{
  "type": "WORD_MASK",
  "version": 1,
  "pattern": "_ _ _ _ _ _",
  "category": "Animales",
  "revealedPositions": []
}
```

### 5.7 `DRAW_EVENT`

Implementado en la Fase 2. Evento validado y con secuencia asignada por
servidor. Se distribuye también al emisor: el trazo local ya se dibujó de
forma optimista y el eco es visualmente idempotente, lo que mantiene la
misma secuencia en todos los clientes.

``` json
{
  "type": "DRAW_EVENT",
  "version": 1,
  "stroke": {
    "strokeId": "stroke_001",
    "sequence": 14,
    "tool": "pen",
    "color": "#1b2433",
    "width": 4,
    "points": [{ "x": 120.5, "y": 90.2 }]
  }
}
```

### 5.8 `CHAT_EVENT`

Mensaje de chat filtrado y validado.

### 5.9 `GUESS_RESULT`

Resultado privado o público según corresponda. No difundir información
que revele la respuesta.

### 5.10 `PLAYER_GUESSED`

Notifica que un jugador acertó, sin revelar la palabra a los demás.

### 5.11 `SCORE_UPDATE`

Publica puntos actualizados.

### 5.12 `TIMER_SYNC`

Incluye `phaseEndsAt` y estado actual. El cliente calcula la
presentación visual.

### 5.13 `ROUND_RESULT`

Revela palabra, participantes que acertaron y resumen de puntuación
cuando la ronda ya terminó.

### 5.14 `MATCH_RESULT`

Resultado final, clasificación individual y por equipos.

### 5.15 `ERROR`

Código estable y mensaje seguro:

``` json
{
  "type": "ERROR",
  "version": 1,
  "requestId": "req_124",
  "code": "NOT_YOUR_TURN",
  "message": "No puedes dibujar en este turno."
}
```

### 5.16 `ROOM_SNAPSHOT.game` (Fases 3 y 4)

El estado de la partida se filtra por rol antes de enviarse. Campos de
`GameView`:

``` ts
interface GameSettings {
  rounds: number;
  turnSeconds: number;
  mode: "individual" | "teams";
  categories: string[];      // vacío = todas las del banco
  difficulty: "any" | "easy" | "medium" | "hard";
  customWordMode: "off" | "only" | "mixed";
}

interface GameView {
  phase: "WORD_SELECTION" | "DRAWING" | "ROUND_RESULTS" | "MATCH_RESULTS";
  mode: "individual" | "teams";
  settings: GameSettings;
  round: number;            // 1-based
  totalRounds: number;
  turn: number;             // 0-based global
  totalTurns: number;       // rondas × participantes
  turnSeconds: number;
  drawerId: string;
  phaseEndsAt: number | null;
  wordLength: number;
  category: string | null;
  wordMask: string;         // "_ _ _ _" para adivinadores
  revealedPositions: number[];
  correctPlayerIds: string[];
  scores: {
    playerId; displayName; avatarId; points; correctGuesses; connected;
    teamId: "A" | "B" | null;
  }[];
  teams: { id: "A" | "B"; name: string; points: number; playerIds: string[] }[];
  youAreDrawer: boolean;
  matchStartedAt: number;
  word: string | null;          // solo dibujante o al revelar
  wordOptions: { id, label }[] | null; // solo dibujante en WORD_SELECTION
  roundResult: RoundResultView | null;
  winnerIds: string[];
  winnerTeamIds: ("A" | "B")[];
}
```

Reglas de privacidad:

- `word` es `null` para los adivinadores durante `WORD_SELECTION` y
  `DRAWING`. Se revela al dibujante y a todos en `ROUND_RESULTS` y
  `MATCH_RESULTS`.
- `wordOptions` solo se envía al dibujante durante `WORD_SELECTION`.
- `wordMask` se construye en servidor; nunca se envía la palabra completa
  en el snapshot de un adivinador.
- El banco de palabras vive solo en `worker/game/words.ts` y no forma
  parte del bundle del cliente.
- Las palabras personalizadas solo viajan en `customWords`, y únicamente
  al anfitrión en `WAITING` o `MATCH_RESULTS`. Nunca se incluyen en
  `GameView` ni se envían a adivinadores.

Reglas de juego implementadas:

- Selección de palabra: hasta 3 opciones (o las que queden en el pool),
  15 s; si el dibujante no elige, el servidor toma la primera opción.
- Sin repetición: cada palabra elegida para dibujar se guarda normalizada
  en `used_words_json` y no vuelve a ofrecerse en los turnos siguientes.
  Si el pool filtrado se agota, se reciclan las palabras y se avisa en el
  chat; mientras queden nuevas no se repite ninguna.
- Cierre anticipado: cuando todos los adivinadores conectados han acertado,
  el turno pasa a `ROUND_RESULTS` sin esperar al temporizador. Los
  desconectados no bloquean el cierre y, al irse el último pendiente, el
  turno también se cierra.
- Pistas: se revelan como máximo dos letras (nunca todas) al 45 % y 75 %
  del turno, mediante alarmas del DO.
- Respuestas: se normalizan (mayúsculas, tildes y espacios) en servidor.
- Puntuación por acierto: `base_orden × factor_tiempo`, redondeada. Base
  100/85/70/55 según el orden (1.º a 4.º+); factor entre 0,4 (tiempo
  agotado) y 1,0 (turno recién empezado) según el tiempo restante.
- El dibujante suma el promedio de los puntos de quienes acertaron en ese
  turno (máximo 100); 0 si nadie acierta. El servidor lo calcula con los
  puntos que guardó en `turn_guesses`, nunca con datos del cliente.
- Cada jugador puntúa una sola vez por turno; el dibujante no puede
  acertar su propia palabra.
- `ROUND_RESULTS` dura 6 s y muestra la palabra y el resumen; después
  rota el dibujante o se pasa a `MATCH_RESULTS`.
- El cierre por tiempo lo ejecuta el servidor aunque ningún cliente
  actúe.
- En modo equipos `teams` agrega la puntuación individual; `winnerIds`
  sigue siendo individual (con desempate por número de aciertos) y
  `winnerTeamIds` indica el equipo o equipos con más puntos. `teams` es
  `[]` en modo individual.
- El pool del turno combina el banco general con las palabras de sala según
  `customWordMode`; `categories` y `difficulty` filtran solo el banco
  general. Los duplicados se comparan tras normalizar.

## 6. Reglas de privacidad por mensaje

  Dato                         Dibujante     Adivinadores
  --------------------- ---------------- ----------------
  Palabra completa                    Sí               No
  Opciones de palabra                 Sí               No
  Cantidad de letras                  Sí               Sí
  Letras reveladas                    Sí               Sí
  Puntos actuales                     Sí               Sí
  Trazos                              Sí               Sí
  Respuestas de otros     Según política   Según política

La palabra completa se revela a todos únicamente al finalizar la ronda.

## 7. Normalización de respuestas

La normalización debe ejecutarse en servidor: 1. Recortar espacios. 2.
Convertir a minúsculas con locale español. 3. Normalizar Unicode. 4.
Reducir espacios consecutivos. 5. Aplicar política explícita de tildes.
6. Comparar con palabra principal y alias.

No aplicar fuzzy matching sin límites: podría permitir respuestas
incorrectas. La política para artículos, plurales y errores tipográficos
debe definirse mediante pruebas y reglas explícitas por palabra.

## 8. Idempotencia

-   Cada comando sensible lleva `requestId`.
-   El servidor mantiene una ventana de deduplicación por jugador.
-   Una respuesta correcta se registra una sola vez por turno.
-   El resultado de partida tiene `matchId` único.
-   D1 debe impedir insertar dos veces el mismo resultado.
-   Reintentos de persistencia no deben sumar puntos otra vez.

## 9. Versionado

-   `version: 1` en mensajes.
-   Cambios incompatibles crean una nueva versión.
-   Rechazar mensajes desconocidos o versiones no soportadas con error
    controlado.
-   Mantener tipos compartidos en un módulo común importable por
    frontend, Worker y pruebas.

## 10. Latido y reconexión del cliente

-   El cliente abre un WebSocket por pestaña; el servidor admite varios
    sockets del mismo `playerId` y consolida la presencia.
-   Latido: `ping` de texto plano cada 15 s y `pong` del runtime. Si no
    hay respuesta en 40 s, el cliente cierra el socket y reconecta.
-   Reconexión automática con espera exponencial de 1 s a 10 s, hasta 8
    intentos consecutivos. El botón `Reconectar` reinicia el ciclo.
-   Un cierre terminal (`4000`–`4004`, `4401`) no reintenta: muestra el
    motivo y detiene el cliente.
-   El cierre o error de un socket anterior nunca modifica el estado del
    socket vigente; el cliente solo atiende eventos de su conexión actual.
-   Tras reconectar, el servidor reenvía `ROOM_SNAPSHOT` y
    `CANVAS_SNAPSHOT`, por lo que el lienzo y el rol se recuperan sin
    pedir nada extra.
-   Si el anfitrión sigue desconectado al vencer la gracia de 60 s, el rol
    pasa al participante conectado con mayor antigüedad. Si vuelve antes,
    conserva el rol.
