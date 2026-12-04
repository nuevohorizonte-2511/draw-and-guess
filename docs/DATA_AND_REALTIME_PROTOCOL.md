# Draw & Guess --- Modelo de datos y protocolo en tiempo real

**Versión:** 1.0\
**Fecha:** 4 de diciembre de 2026\
**Estado:** Contrato inicial sujeto a revisión durante la implementación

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

### 2.1 `players`

  Campo          Tipo      Regla
  -------------- --------- --------------------
  id             TEXT      PK
  display_name   TEXT      2--20 caracteres
  avatar_id      TEXT      catálogo permitido
  created_at     INTEGER   UTC ms
  updated_at     INTEGER   UTC ms
  status         TEXT      active/blocked

No guardar credenciales de sesión en texto plano.

### 2.2 `player_stats`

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

### 2.3 `matches`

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

### 2.4 `match_players`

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

### 2.5 `word_categories`

-   `id` TEXT PK
-   `name` TEXT
-   `is_active` INTEGER
-   `sort_order` INTEGER

### 2.6 `default_words`

-   `id` TEXT PK
-   `category_id` TEXT FK
-   `word` TEXT
-   `normalized_word` TEXT
-   `difficulty` TEXT
-   `aliases_json` TEXT nullable
-   `is_active` INTEGER

No exponer el banco completo al cliente si no es necesario.

### 2.7 Índices sugeridos

-   `player_stats(total_points DESC)`
-   `player_stats(wins DESC)`
-   `matches(ended_at DESC)`
-   `match_players(player_id, match_id)`
-   `default_words(category_id, difficulty, is_active)`

El ranking debe usar índices y consultas paginadas; evitar cargar toda
la tabla.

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

## 4. Mensajes cliente → servidor

Todos los mensajes deben incluir `type`, `version` y un `requestId`
cuando se necesite correlación.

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

``` json
{
  "type": "DRAW_STROKE",
  "version": 1,
  "strokeId": "stroke_001",
  "sequence": 14,
  "tool": "pen",
  "color": "#202020",
  "width": 5,
  "points": [
    { "x": 120.5, "y": 90.2 },
    { "x": 123.1, "y": 92.7 }
  ],
  "completed": false
}
```

El servidor debe ignorar o rechazar `sequence` del cliente si no
coincide con el flujo esperado; preferiblemente asignará la secuencia
definitiva. Validar: - solo dibujante activo; - fase `DRAWING`; - color
hexadecimal permitido; - ancho dentro del rango; - puntos finitos dentro
del lienzo lógico; - máximo de puntos por mensaje; - máximo de bytes; -
frecuencia por conexión.

### 4.4 `DRAW_UNDO`

``` json
{
  "type": "DRAW_UNDO",
  "version": 1,
  "requestId": "req_125"
}
```

### 4.5 `DRAW_CLEAR`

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

Evento validado y con secuencia asignada por servidor. Distribuir a
todos excepto al emisor si la reproducción local ya se realizó.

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
