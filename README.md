# Draw & Guess

Juego web privado multijugador de dibujo y adivinanza.

## Estado

**Fases 0, 1, 2, 3 y 4 verificadas en local y en el preview.** El repositorio contiene React +
TypeScript + Vite, el Worker, Durable Objects con SQLite, D1, el lobby en tiempo real, un lienzo de
práctica sincronizado, la partida individual por turnos y el modo equipos con categorías, dificultad
y palabras personalizadas por sala.

- Fase 0: entorno y prueba de arquitectura — verificada, incluida la hibernación real del DO.
- Fase 1: perfiles y salas privadas — desplegada y verificada en local y en el preview.
- Fase 2: motor Canvas y WebSocket — desplegada y verificada en local y en el preview.
- Fase 3: partida individual — desplegada y verificada en local y en el preview.
- Fase 4: equipos y palabras personalizadas — desplegada y verificada en local y en el preview.
- Incidencia post-Fase 4: presencia y reconexión corregidas el 2026-12-07 y verificadas en el preview
  (latido, presencia por sockets vivos, reconexión automática y conservación del anfitrión).

Preview:

```text
https://draw-and-guess-2511.iasdnuevohorizonte2511.workers.dev
```

## Qué incluye la Fase 1

- Perfil de invitado con nombre visible (2–20 caracteres) y avatar del catálogo.
- Identidad emitida por el Worker y firmada con HMAC-SHA256 en una cookie `HttpOnly`
  (`dng_session`), sin registro.
- Salas privadas con código de seis caracteres (`A–Z` sin `O`/`I` y `2–9`, sin `0`/`1`).
- Lobby en tiempo real con capacidad máxima de 12 jugadores.
- Rol de anfitrión, expulsión y transferencia automática tras 60 s de desconexión.
- Salida voluntaria, reconexión sin duplicar al jugador y cierre de salas vacías tras 30 min.
- Validación de esquema, tamaño y frecuencia de los mensajes en el Durable Object.

El servidor es la autoridad del lobby: deriva la identidad de la cookie firmada y no confía en un
`playerId` enviado por el cliente.

## Qué incluye la Fase 2

- Lienzo lógico fijo de 1000 × 600 unidades que se adapta al tamaño de pantalla.
- Pincel, ocho colores, grosor de 1 a 32 y borrador.
- Envío de puntos por lotes (cada ~80 ms o al alcanzar 256 puntos), nunca imágenes completas.
- Secuencia incremental asignada por el servidor para cada trazo y cada limpieza.
- El servidor rechaza trazos de no-dibujantes y puntos fuera de los límites del lienzo.
- Persistencia efímera del lienzo en SQLite del Durable Object, con un máximo de 1200 trazos.
- Snapshot del lienzo al conectar y solicitud de resincronización si se detecta un hueco.
- Recuperación del dibujo al recargar o reconectar.
- Latido `ping`/`pong` cada 15 s (respuesta automática del runtime) y reconexión automática con
  espera exponencial si la conexión deja de responder. La presencia se calcula con los sockets
  vivos, así que el cierre de una pestaña anterior no marca desconectado al jugador.
- Durante `WAITING`, el anfitrión es el dibujante de práctica y el resto observa; durante
  `DRAWING`, dibuja el jugador del turno.

El cliente dibuja de forma optimista mientras espera el eco del servidor. El servidor conserva la
autoridad sobre autoría, límites, secuencia y contenido difundido.

## Qué incluye la Fase 3

- Partida individual por turnos con rondas de 1, 3, 5 o 7 y turnos de 30, 60, 80 o 100 segundos.
- Estados de partida `WORD_SELECTION`, `DRAWING`, `ROUND_RESULTS` y `MATCH_RESULTS`, además de
  `WAITING` y `CLOSED` en la sala.
- Tres opciones de palabra para el dibujante; si no elige en 15 s, el servidor escoge una.
- La palabra secreta solo viaja al dibujante. Los adivinadores reciben longitud, categoría y una
  máscara parcial; el banco de palabras vive solo en el servidor.
- Chat y respuestas por el mismo canal: durante `DRAWING`, los adivinadores compiten escribiendo
  la palabra; el dibujante y quien ya acertó solo chatean.
- Pistas automáticas de hasta dos letras al 45 % y 75 % del turno, ejecutadas por alarmas del
  Durable Object.
- Puntuación autoritativa del servidor: base por orden (100/85/70/55) multiplicada por la rapidez
  (0,4–1,0 según el tiempo restante); el dibujante recibe el promedio de los puntos de quienes
  aciertan y 0 si nadie acierta. A igualdad de puntos gana quien tenga más aciertos.
- Temporizador autoritativo: el servidor cierra el turno por tiempo aunque ningún cliente actúe.
- Rotación de dibujante y resultados de turno de 6 s; al terminar todas las rondas se muestra el
  marcador final y el anfitrión puede iniciar una revancha.
- Reconexión de participantes durante la partida; los ajenos reciben `ROOM_IN_PROGRESS` y el
  cierre WebSocket 4004.
- Cada jugador puntúa una sola vez por turno y el dibujante no puede acertar su propia palabra.

El servidor es la autoridad de turnos, temporizadores, palabra secreta, aciertos y puntuaciones.
El cliente nunca envía `isCorrect`, puntuaciones ni un `playerId` fiable.

## Qué incluye la Fase 4

- Modo individual o por equipos, seleccionable al iniciar y al pedir revancha.
- Dos equipos (`A` y `B`) con asignación manual del anfitrión o reparto automático equilibrado.
- El reparto automático alterna equipos y completa huecos; al iniciar se exige al menos un jugador
  conectado por equipo (`TEAMS_REQUIRED`).
- Los participantes se intercalan por equipo al fijar el orden de turnos, para alternar dibujantes.
- Marcador de equipos agregado a partir de la puntuación individual; se muestran clasificación
  individual y de equipos, y `winnerTeamIds` identifica al equipo ganador.
- Banco de palabras con categorías y dificultad (`easy`, `medium`, `hard`) derivada de la longitud.
- Filtros de categoría y dificultad validados en servidor; el pool del turno exige al menos tres
  opciones (`WORD_POOL_TOO_SMALL`).
- Palabras personalizadas por sala: añadir una a una o importar texto separado por líneas o comas.
- Las palabras de sala viven en SQLite del Durable Object, aisladas por sala, y solo las ve el
  anfitrión mientras la sala está en `WAITING` o `MATCH_RESULTS`.
- Duplicados normalizados rechazados (`DUPLICATE_WORD`); máximo 50 palabras por mensaje y 100 por
  sala (`WORD_LIMIT_REACHED`).
- Modos de palabras de sala: `off` (solo banco general), `only` (solo palabras de sala) y `mixed`
  (banco filtrado más palabras de sala).

El servidor sigue siendo la autoridad de equipos, configuración, pool de palabras, aciertos y
puntuación. Ningún cliente recibe la palabra secreta ni el banco de palabras de la sala durante la
partida.

## Requisitos

- Node.js >= 22.12 (probado con 26.4.0). Ver `.nvmrc`.
- npm (probado con 11.17.0).
- Git.
- Cuenta Cloudflare solo para desplegar.

### Windows y PowerShell

Si `npm` o `npx` fallan con «no se puede cargar el archivo npm.ps1», usa `npm.cmd` y `npx.cmd`,
o ejecuta los scripts con `npm.cmd run <script>`. Este repositorio no modifica la política de
ejecución del sistema.

## Instalación

```powershell
npm.cmd install
Copy-Item .dev.vars.example .dev.vars
npm.cmd run cf-typegen
npm.cmd run db:migrate:local
```

`cf-typegen` genera `worker-configuration.d.ts` a partir de `wrangler.jsonc`. Hay que repetirlo
cuando cambien los bindings. `.dev.vars` es local, está ignorado por Git y contiene
`SESSION_SIGNING_SECRET` para desarrollo.

## Comandos

| Comando | Descripción |
| --- | --- |
| `npm.cmd run dev` | Vite + Worker + DO + D1 en `http://localhost:5173` |
| `npm.cmd run build` | Typecheck y build a `dist/` |
| `npm.cmd run preview` | Sirve `dist/` en `http://localhost:4173` |
| `npm.cmd run typecheck` | TypeScript estricto en los cuatro proyectos |
| `npm.cmd test` | Pruebas unitarias con Vitest |
| `npm.cmd run db:migrate:local` | Aplica migraciones D1 locales |
| `npm.cmd run db:query:local` | Consulta `schema_meta` en D1 local |
| `npm.cmd run db:migrate:remote` | Aplica migraciones en la D1 remota (acción real) |
| `npm.cmd run db:query:remote` | Consulta `schema_meta` en la D1 remota |
| `npm.cmd run deploy` | Build y despliegue del Worker (acción real) |

## Probar la Fase 2 en local

1. Ejecuta `npm.cmd run dev` y abre `http://localhost:5173`.
2. Elige un nombre y un avatar; crea una sala y copia el código.
3. Abre la sala en otra pestaña o navegador, guarda otro perfil y únete con el código.
4. El anfitrión verá la barra de herramientas del lienzo; el invitado verá el lienzo en modo
   observador.
5. Dibuja, cambia de color y grosor, usa el borrador y pulsa **Limpiar lienzo**.
6. Comprueba que el invitado ve los mismos trazos y la limpieza en tiempo real.
7. Recarga la pestaña del invitado: el lienzo debe recuperarse desde el snapshot del servidor.
8. Intenta dibujar desde la sesión del invitado: la barra no aparece y el servidor rechazaría
   cualquier trazo enviado manualmente.

En el lobby también puedes comprobar la expulsión de un jugador, la salida voluntaria y la
transferencia de anfitrión tras 60 s sin conexión.

Para las pruebas de integración con códigos de cierre WebSocket conviene usar `wrangler dev`
sobre un build reciente, no el proxy de Vite:

```powershell
npm.cmd run build
npx.cmd wrangler dev --port 8787 --var SESSION_SIGNING_SECRET:dev-only-session-secret-cambiar-en-produccion
```

## Probar la Fase 3 en local

1. Sigue los pasos de la Fase 2 para crear una sala con al menos dos jugadores conectados.
2. El anfitrión pulsa **Iniciar partida** y elige rondas y duración de turno.
3. Solo el dibujante del turno ve las tres opciones de palabra; elige una o deja que el servidor
   la seleccione al agotarse los 15 s.
4. Durante `DRAWING`, el dibujante dibuja y el resto escribe respuestas en el chat. Las pistas van
   apareciendo solas con el paso del tiempo.
5. Comprueba que el primer acierto puntúa y muestra `+N` puntos en el chat, que repetir la palabra
   no vuelve a puntuar, que quien adivina antes o más temprano obtiene más puntos y que el dibujante
   no puede acertar su propia palabra.
6. Espera al cierre del turno: aunque nadie actúe, el servidor pasa a `ROUND_RESULTS` y rota al
   siguiente dibujante.
7. Al terminar todas las rondas verás el marcador final y el botón de revancha del anfitrión.
8. Abre una sesión ajena con el código en plena partida: `/api/rooms/:code` devuelve
   `canJoin: false` y el WebSocket rechaza la entrada con `ROOM_IN_PROGRESS` y el cierre 4004.

## Probar la Fase 4 en local

1. Crea una sala con al menos tres jugadores conectados.
2. En la configuración de partida, elige **Partida por equipos** y usa **Reparto automático** o
   asigna cada jugador a un equipo con el selector.
3. Comprueba que el botón de inicio se bloquea si un equipo queda sin jugadores conectados.
4. Marca una o varias categorías y elige una dificultad; el servidor rechazará configuraciones no
   válidas y pools con menos de tres palabras.
5. En **Palabras personalizadas**, añade palabras sueltas o pega una lista separada por líneas o
   comas. Comprueba que las tildes se conservan, que los duplicados normalizados se rechazan y que
   solo el anfitrión ve la lista.
6. Elige el uso de palabras de sala: desactivadas, solo de sala o mezcladas. Con **solo de sala**
   necesitas al menos tres palabras.
7. Inicia la partida y comprueba que el marcador muestra los dos equipos y que los puntos
   individuales se suman al equipo correcto.
8. Abre otra sala: sus palabras personalizadas deben estar vacías y no compartirse con la primera.

## Resultados verificados

Fase 0:

- Dos clientes intercambian mensajes.
- 12 clientes conectados a la vez reciben la misma difusión.
- El contador del Durable Object sobrevive al reinicio del servidor de desarrollo.
- **Hibernación real del DO verificada en el preview** (2026-12-05): dos WebSockets siguieron
  abiertos durante 89 s mientras el Durable Object se evictaba y reanudaba tres veces
  (`instanceId` distinto), `clientCount` se mantuvo en 2 y los ecos y alarmas siguieron llegando.

Fase 1 (local, 2026-12-05):

- `npm.cmd test`: 38 pruebas unitarias (perfil, código de sala, protocolo y sesión).
- 12 jugadores entran y el lobby refleja la presencia; el jugador 13 recibe `ROOM_FULL` (4002).
- Un jugador normal no puede expulsar; el anfitrión sí, y el expulsado recibe el cierre 4001.
- Salir de la sala actualiza el lobby (cierre 1000) y reconectar no duplica la entrada.
- El anfitrión desconectado transfiere el rol tras 60 s de gracia.
- Dos salas mantienen estado aislado y las cookies inválidas se rechazan.
- D1 local aplica `0002_profiles_and_rooms.sql` y `schema_version = 2`.

Fase 1 (preview, 2026-12-05):

- `schema_version = 2` en la D1 remota.
- Sesión anónima rechazada; cookie firmada `HttpOnly` y `Secure` emitida y verificada.
- Sala privada creada y resuelta por código; WebSocket entrega el snapshot del lobby.
- Las cookies falsas se rechazan.

Fase 2 (local, 2026-12-05):

- `npm.cmd test`: 55 pruebas unitarias, incluidas coordenadas, validadores de trazo y límites de
  mensaje.
- Integración con `wrangler dev`: 12 comprobaciones específicas del lienzo y 13 del lobby.
- El anfitrión recibe `canDraw: true` durante `WAITING`; el invitado recibe `false`.
- Trazos de no-dibujantes y limpiezas no autorizadas se rechazan con `FORBIDDEN`.
- Puntos fuera de 0–1000 × 0–600 se rechazan con `BAD_MESSAGE`.
- Dibujante y observador reciben el mismo `DRAW_EVENT` con secuencia asignada por servidor.
- `CANVAS_REQUEST` y la reconexión recuperan el lienzo y la secuencia, incluso tras limpiar.
- Los eventos de trazo ocupan menos de 1 KiB y nunca contienen una imagen completa.

Fase 2 (preview, 2026-12-05):

- Worker desplegado en la versión `6e976f0c-47f3-463a-96e3-de85397e34b7`.
- La misma suite de lienzo supera 12/12 comprobaciones contra el preview: snapshots, permisos,
  límites, secuencia, limpieza y recuperación al reconectar.
- El bundle desplegado incluye el componente del lienzo y los mensajes `CANVAS_*`.
- No se aplicó ninguna migración D1: el lienzo usa SQLite del Durable Object.

Fase 3 (local, 2026-12-06):

- `npm.cmd test`: 101 pruebas unitarias, incluidas reglas de partida, puntuación por orden y rapidez,
  pistas, turnos y protocolo.
- Integración con `wrangler dev`: 22 comprobaciones específicas de la partida, más 12 del lienzo y
  13 del lobby.
- El servidor exige al menos dos jugadores conectados y solo el anfitrión inicia o reinicia.
- Solo el dibujante recibe las opciones de palabra y la palabra secreta nunca llega a los
  adivinadores; el snapshot del adivinador solo incluye longitud, categoría y máscara.
- El servidor rechaza la selección de palabra de no-dibujantes, trazos de no-dibujantes y
  transiciones de estado inválidas.
- El dibujante no puede acertar su propia palabra; cada adivinador puntúa una sola vez por turno.
- El turno se cierra por tiempo aunque ningún cliente actúe y el servidor selecciona la palabra si
  el dibujante no elige.
- La reconexión de participantes funciona durante la partida; expulsar durante la partida se
  rechaza.
- Un jugador ajeno no puede entrar: `/api/rooms/:code` devuelve `canJoin: false`, el WebSocket
  envía `ERROR ROOM_IN_PROGRESS` y el cierre 4004.
- El bundle del cliente no contiene el banco de palabras (`worker/game/words.ts`).
- No se requiere migración D1: la partida vive en SQLite del Durable Object.

Fase 3 (preview, 2026-12-06):

- Worker desplegado en la versión `70bf244a-b44f-4b46-aa5f-5387025df49f`.
- La suite de partida supera 22/22 comprobaciones contra el preview, incluidos el filtrado de la
  palabra, la puntuación única, el cierre por tiempo, la selección automática y el rechazo
  `ROOM_IN_PROGRESS` con cierre 4004.
- La regresión del lienzo supera 12/12 comprobaciones contra el preview.
- El bundle desplegado no contiene el banco de palabras.
- No se aplicó ninguna migración D1.

Fase 4 (local, 2026-12-07):

- `npm.cmd test`: 92 pruebas unitarias, incluidas configuración, dificultad, equipos, palabras de
  sala, pool de palabras y validación del protocolo.
- Integración con `wrangler dev`: 15 comprobaciones nuevas, además de las suites anteriores.
- El anfitrión añade e importa palabras normalizadas; los invitados y los clientes durante la
  partida nunca reciben `customWords`.
- Los duplicados normalizados, el HTML y las palabras fuera de rango se rechazan en servidor.
- El reparto automático equilibra los equipos; la asignación manual funciona; el servidor impide
  iniciar con un equipo vacío con `TEAMS_REQUIRED`.
- Las palabras están aisladas por sala y la misma palabra puede existir en dos salas distintas.
- La configuración inválida se rechaza con `BAD_MESSAGE`; un pool insuficiente con
  `WORD_POOL_TOO_SMALL`.
- La puntuación individual se agrega al equipo correcto y el marcador de equipos coincide con la
  suma individual.
- El bundle del cliente no contiene el banco de palabras ni las palabras de prueba.
- No se requiere migración D1: los equipos y las palabras de sala usan SQLite del Durable Object.

Fase 4 (preview, 2026-12-07):

- Worker desplegado en la versión `a665df13-12dd-4937-b418-a2733fbce832`.
- La suite de Fase 4 supera 15/15 comprobaciones contra el preview: palabras de sala, privacidad,
  duplicados, equipos automáticos y manuales, equipos vacíos, aislamiento por sala, validación de
  configuración, pool mínimo y puntuación de equipo.
- El bundle desplegado no contiene el banco de palabras ni las palabras de prueba.
- No se aplicó ninguna migración D1: los Durable Objects existentes migran sus columnas al abrirse.

Incidencia de presencia y reconexión (2026-12-07):

- Corregido que el anfitrión perdiera el rol al reconectar y que ambos jugadores aparecieran
  desconectados sin estarlo.
- Causa: el cliente borraba la referencia al socket nuevo cuando llegaba el cierre del anterior, y
  la presencia dependía de eventos de cierre que podían no llegar (conexiones medio abiertas).
- La suite de presencia y reconexión supera 9/9 comprobaciones en local y en el preview: presencia
  mutua, latido `ping`/`pong`, reconexión sin perder el rol, dibujo visible, varias pestañas, cierre
  del socket anterior, reconexión dentro de la gracia y transferencia tras 60 s.
- Las 98 pruebas unitarias pasan, incluidas las nuevas de presencia con varios sockets.
- Worker desplegado en la versión `99635838-92e8-4820-b429-1c19c699e64b`; la suite de Fase 4 sigue
  superando 15/15 contra el preview y no se aplicó ninguna migración D1.

Cambio de puntuación: orden y rapidez (local, 2026-12-08):

- Los aciertos ya no dan una cantidad fija. El servidor calcula `base_orden × rapidez`: base
  100/85/70/55 según el orden y factor entre 0,4 y 1,0 según el tiempo restante del turno.
- El dibujante recibe el promedio de los puntos que obtuvieron los adivinadores ese turno (máximo
  100) en lugar del 50/100 fijo.
- A igualdad de puntos gana quien tenga más aciertos. El aviso del chat muestra los puntos obtenidos.
- Resultados locales: primer acierto 100 y segundo acierto 79 en un turno de 60 s; dibujante con
  dos aciertos, 90 puntos.
- Verificación: 102 pruebas unitarias; suite de puntuación 7/7; Fase 4 15/15; presencia 8/8.
- No requiere migración D1: la tabla `turn_guesses` del Durable Object se crea al abrirse.
- Worker desplegado en la versión `07e3896c-ddb0-4ede-9ba2-58d3fe234038` (número 11). Contra el
  preview: puntuación 7/7 (primer acierto 100, segundo 79, dibujante 90), presencia y reconexión
  8/8 y Fase 4 15/15.
- Las suites de integración crean muchos usuarios seguidos; si se ejecutan varias en menos de un
  minuto, el limitador de `/api/session` devuelve `429` y hay que esperar a que venza la ventana.

## Pantalla de partida (2026-12-08)

Durante la partida la interfaz funciona como un tablero:

- En escritorio y portátil: turno, palabra y lienzo en la columna principal, con el marcador y el
  chat fijos a la derecha. Todo cabe en la ventana sin deslizar la página.
- En móvil: una sola columna con la cabecera del turno fija arriba, el lienzo a ancho completo y
  el chat justo debajo; el marcador y la lista de jugadores quedan a continuación.
- El código de sala, el estado de conexión y «Salir de la sala» están en la barra superior, así
  que no hay paneles de relleno durante el juego.
- El lienzo se adapta al espacio disponible y se redibuja al cambiar el tamaño de la ventana.

Verificado con Chrome headless a 1440×900, 1280×720 y 390×844: temporizador, palabra, lienzo,
marcador y chat visibles, sin scroll de página en escritorio y portátil. No se modificó el
servidor, el protocolo ni el esquema.

Desplegado en el Worker `9ccd04b1-ed46-4b33-b416-e715a79b7c6b` el 2026-12-08 y comprobado contra
el preview con el mismo navegador headless.

## Ajustes de partida (2026-12-08)

- El turno pasa a `ROUND_RESULTS` en cuanto aciertan todos los adivinadores conectados, sin esperar
  al temporizador. Un jugador desconectado no impide el cierre; si se va el último pendiente, el
  turno se cierra en ese momento.
- Cada palabra elegida para dibujar se guarda normalizada y no vuelve a ofrecerse durante el resto
  de la partida. Si el pool filtrado se agota, se reciclan las palabras y el chat lo avisa; mientras
  queden palabras nuevas no se repite ninguna.
- El banco general crece de 82 a 360 palabras (40 por categoría), con la dificultad derivada de la
  longitud como antes.
- Las partidas con una o dos palabras disponibles ya no se cancelan: se ofrecen esas opciones en
  lugar de exigir tres.
- Verificación local: 109 pruebas unitarias e integración 4/4 con WebSockets reales (5 jugadores con
  un adivinador ausente y 3 jugadores con 2 palabras para comprobar rotación y reciclado).
- Sin migración D1: `game.used_words_json` se crea o migra con `ensureColumn` en SQLite del Durable
  Object.
- Desplegado en el preview el 2026-12-08 (Worker `31af6435-5ff1-445b-8025-a46d1046aba4`); la suite de
  cierre anticipado y palabras sin repetición supera 4/4 comprobaciones contra el preview.

Limitaciones conocidas:

- La evicción del DO no se puede forzar en local; se comprobó en el preview de la Fase 0.
- Cerrar la pestaña sin pulsar **Salir de la sala** deja al jugador como desconectado y conserva
  su sitio hasta que la sala se cierra por inactividad; es el precio de permitir reconexión.
- El lienzo no tiene deshacer, formas ni relleno; guarda como máximo 1200 trazos en el Durable
  Object y se borra al limpiar, al cerrar la sala o al empezar un turno.
- Los resultados de partida son efímeros en el Durable Object; la persistencia en D1 y las
  estadísticas pertenecen a la Fase 5.
- El reparto automático equilibra por número de jugadores, no por habilidad.
- Las palabras de sala se validan con comprobaciones básicas (longitud, duplicados, HTML, dígitos y
  caracteres de control); no hay moderación semántica ni lista de términos ofensivos.
- Las palabras personalizadas solo las ve el anfitrión mientras puede editarlas; no se muestran a
  los invitados ni se conservan fuera de la sala.
- La dificultad se deriva de la longitud de la palabra y no de una clasificación manual.
- En `wrangler dev` el FIN de un cierre iniciado por el servidor puede demorarse; por eso el
  rechazo envía además un `ERROR` estable antes del cierre.

## Estructura

```text
docs/                  Especificación, arquitectura, protocolo y plan
migrations/            Migraciones D1 versionadas
shared/                Tipos y validadores compartidos (canvas, partida, DTOs públicos)
src/                   Aplicación React
  components/          Componentes reutilizables (avatar)
  features/canvas/     Lienzo de dibujo y herramientas
  features/game/       Panel de partida, marcador y chat
  features/profile/    Sesión y formulario de perfil
  lib/                 Cliente HTTP y router
  pages/               Inicio y lobby
worker/                Worker y Durable Object
  api/                 Sesión, salas y rate limiting
  auth/                Cookie firmada y jugador actual
  durable-objects/     GameRoom (autoridad del lobby, lienzo y partida)
  game/                Banco de palabras y lógica de partida (solo servidor)
tests/unit/            Pruebas unitarias
```

## Migraciones D1

Las migraciones viven en `migrations/` y se aplican en orden:

- `0001_init.sql`: tabla de infraestructura y `schema_version = 1`.
- `0002_profiles_and_rooms.sql`: `players`, `rooms`, índice de códigos y `schema_version = 2`.

En local: `npm.cmd run db:migrate:local`. En remoto: `npm.cmd run db:migrate:remote` (acción real
sobre la base de la cuenta). Revisar cada migración antes de aplicarla en remoto.

## Despliegue

El Worker desplegado se llama `draw-and-guess-2511` y usa
`https://draw-and-guess-2511.iasdnuevohorizonte2511.workers.dev`. El subdominio
`iasdnuevohorizonte2511.workers.dev` pertenece a la cuenta; `draw-and-guess.workers.dev` ya
estaba ocupado, por eso el nombre del Worker lleva sufijo.

La Fase 1 está publicada con la migración `0002` aplicada en la D1 remota y el secreto
`SESSION_SIGNING_SECRET` configurado. El secreto obsoleto `POC_ACCESS_KEY` fue eliminado. Las
Fases 2, 3 y 4 no requieren migración D1: el lienzo, la partida, los equipos y las palabras de sala
viven en SQLite del Durable Object. La Fase 3 se desplegó el 2026-12-06 en la versión
`70bf244a-b44f-4b46-aa5f-5387025df49f`. La Fase 4 se desplegó el 2026-12-07 en la versión
`a665df13-12dd-4937-b418-a2733fbce832` y quedó verificada en el preview.

Para volver a desplegar cambios:

```powershell
npm.cmd run deploy
```

Para rotar el secreto de sesión (invalida las sesiones emitidas):

```powershell
npx.cmd wrangler secret put SESSION_SIGNING_SECRET
```

En un entorno nuevo, el orden completo es:

```powershell
npm.cmd run db:migrate:remote
npx.cmd wrangler secret put SESSION_SIGNING_SECRET
npm.cmd run deploy
```

Sin `SESSION_SIGNING_SECRET`, `/api/session` responde 503 y el despliegue falla cerrado.

## Documentos

- `docs/PROJECT_SPEC.md`: alcance, reglas y requisitos funcionales.
- `docs/TECHNICAL_ARCHITECTURE.md`: arquitectura y responsabilidades.
- `docs/DATA_AND_REALTIME_PROTOCOL.md`: modelo de datos y contrato WebSocket.
- `docs/DEVELOPMENT_PLAN.md`: fases, pruebas y criterios de aceptación.
- `AGENTS.md`: instrucciones para OpenCode y agentes de código.

## Decisiones principales

- Salas privadas.
- 8–12 jugadores.
- React + TypeScript + Vite.
- Cloudflare Workers.
- Durable Objects SQLite para estado y tiempo real por sala.
- Cloudflare D1 para persistencia y ranking.
- WebSocket con Hibernation API.
- Modo individual y equipos.
- Avatares prediseñados.
- Palabras personalizadas por sala.
- Identidad de invitado sin registro obligatorio.

## Costos

El diseño busca utilizar planes gratuitos, pero no garantiza costo cero ilimitado. Revisar
cuotas vigentes, consumo y configuración de facturación antes de publicar.
