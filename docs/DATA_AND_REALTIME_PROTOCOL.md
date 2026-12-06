# Draw & Guess --- Modelo de datos y protocolo en tiempo real

**Versión:** 1.2\
**Fecha:** 5 de diciembre de 2026\
**Estado:** Contrato del lobby (Fase 1) y del lienzo (Fase 2) implementado;
mensajes de partida sujetos a revisión en fases posteriores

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
  | "STARTING"
  | "WORD_SELECTION"
  | "DRAWING"
  | "ROUND_RESULTS"
  | "NEXT_TURN"
  | "MATCH_RESULTS"
  | "FINISHED"
  | "CANCELLED";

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
`joined_at`, `connected` y `last_seen_at`). Los estados reales son
`WAITING` y `CLOSED`; el resto se añadirá con la partida. La capacidad es
12 y cada jugador se identifica por el `playerId` derivado de la cookie.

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

## 4. Mensajes cliente → servidor

Todos los mensajes deben incluir `type`, `version` y un `requestId`
cuando se necesite correlación.

### 4.0 Mensajes del lobby y del lienzo implementados (Fases 1 y 2)

``` json
{ "type": "PING", "version": 1 }
{ "type": "LEAVE_ROOM", "version": 1 }
{ "type": "HOST_KICK_PLAYER", "version": 1, "requestId": "req_130", "targetPlayerId": "uuid" }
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
  código 1000.
- `HOST_KICK_PLAYER`: solo el anfitrión puede ejecutarlo. El objetivo
  debe seguir en la sala y no puede ser el propio anfitrión.
- `DRAW_STROKE`: solo el dibujante puede enviarlo. El `stroke` va
  anidado y no incluye `sequence`: el servidor asigna la secuencia
  definitiva y responde con `DRAW_EVENT`. `tool` es `pen` o `eraser`;
  `color` debe ser `#rrggbb` en minúsculas; `width` es un entero de 1 a
  32; `strokeId` usa de 1 a 64 caracteres `A-Z`, `a-z`, `0-9`, `_` o `-`.
- `DRAW_CLEAR`: solo el dibujante puede ejecutarlo. Vacía el lienzo,
  incrementa la secuencia y difunde `CANVAS_CLEARED`.
- `CANVAS_REQUEST`: pide un `CANVAS_SNAPSHOT` al servidor. El cliente lo
  usa al detectar un hueco de secuencia.

Durante `WAITING` el dibujante es el anfitrión (lienzo de práctica). La
Fase 3 sustituirá esta regla por el dibujante del turno.

Límites y validación del servidor:

- Mensaje máximo absoluto: 8 KiB (`ROOM_MAX_MESSAGE_BYTES`).
- Mensajes que no son `DRAW_STROKE`: 1 KiB (`ROOM_MAX_LOBBY_MESSAGE_BYTES`).
- Máximo 256 puntos por lote (`CANVAS_MAX_POINTS_PER_BATCH`).
- Puntos finitos dentro de 0–1000 en X y 0–600 en Y.
- Rate limit: 150 mensajes de dibujo y 30 mensajes generales por jugador
  cada 10 s. Los mensajes inválidos consumen la cuota general.
- Los trazos se guardan por lote en el Durable Object, nunca en D1.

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
  "requestId": "req_129"
}
```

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

## 5. Mensajes servidor → cliente

### 5.0 Mensajes del lobby y del lienzo implementados (Fases 1 y 2)

- `ROOM_SNAPSHOT`: `{ code, status, capacity, you: { playerId, isHost,
  canDraw }, drawerId, players, serverTime }`. Se envía al conectar, al
  cambiar la presencia y al transferir el anfitrión. `drawerId` y
  `you.canDraw` identifican al dibujante de práctica.
- `PLAYER_JOINED`: `{ player, players }` para el resto del lobby.
- `PLAYER_LEFT`: `{ playerId, reason: "left" | "disconnected" | "kicked",
  players }`.
- `HOST_CHANGED`: `{ hostPlayerId, players }` tras la gracia de 60 s.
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
- `PONG`: `{ serverTime }`.
- `ERROR`: `{ code, message, requestId? }` con códigos estables
  (`BAD_JSON`, `BAD_MESSAGE`, `UNSUPPORTED_VERSION`, `MESSAGE_TOO_LARGE`,
  `RATE_LIMITED`, `FORBIDDEN`, `PLAYER_NOT_FOUND`, etc.).

Cada `RoomPlayerView` es `{ id, displayName, avatarId, isHost, connected }`.
Los mensajes 5.1–5.15 siguientes describen el contrato de partida y
todavía no están implementados, salvo `DRAW_EVENT` (5.7), que ya usa el
esquema de `CANVAS_SNAPSHOT`/`DRAW_STROKE`.

Códigos de cierre WebSocket del lobby:

| Código | Motivo |
| --- | --- |
| 1000 | salida voluntaria o cierre normal |
| 4000 | sala no encontrada |
| 4001 | expulsado por el anfitrión |
| 4002 | sala completa |
| 4003 | sala cerrada |
| 4401 | sesión no autorizada |
| 4500 | error interno |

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
