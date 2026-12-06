# Draw & Guess

Juego web privado multijugador de dibujo y adivinanza.

## Estado

**Fase 0 y Fase 1 verificadas en local y en el preview. Fase 2 implementada, desplegada y
verificada en local y en el preview.** El repositorio contiene React + TypeScript + Vite, el
Worker, Durable Objects con SQLite, D1, el lobby en tiempo real y un lienzo de práctica
sincronizado. La lógica de partida por turnos (palabras y puntuación) todavía no está
implementada.

- Fase 0: entorno y prueba de arquitectura — verificada, incluida la hibernación real del DO.
- Fase 1: perfiles y salas privadas — desplegada y verificada en local y en el preview.
- Fase 2: motor Canvas y WebSocket — desplegada y verificada en local y en el preview.
- Fase 3: partida individual — siguiente.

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
- Durante `WAITING`, el anfitrión es el dibujante de práctica y el resto observa. La Fase 3
  sustituirá este rol por el dibujante del turno.

El cliente dibuja de forma optimista mientras espera el eco del servidor. El servidor conserva la
autoridad sobre autoría, límites, secuencia y contenido difundido.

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

Limitaciones conocidas:

- La evicción del DO no se puede forzar en local; se comprobó en el preview de la Fase 0.
- Cerrar la pestaña sin pulsar **Salir de la sala** deja al jugador como desconectado y conserva
  su sitio hasta que la sala se cierra por inactividad; es el precio de permitir reconexión.
- El lienzo de práctica no tiene deshacer, formas ni relleno; guarda como máximo 1200 trazos en el
  Durable Object y se borra al limpiar o cerrar la sala.
- La partida por turnos, las palabras y la puntuación pertenecen a fases posteriores.

## Estructura

```text
docs/                  Especificación, arquitectura, protocolo y plan
migrations/            Migraciones D1 versionadas
shared/                Tipos y validadores compartidos (canvas, DTOs públicos)
src/                   Aplicación React
  components/          Componentes reutilizables (avatar)
  features/canvas/     Lienzo de dibujo y herramientas
  features/profile/    Sesión y formulario de perfil
  lib/                 Cliente HTTP y router
  pages/               Inicio y lobby
worker/                Worker y Durable Object
  api/                 Sesión, salas y rate limiting
  auth/                Cookie firmada y jugador actual
  durable-objects/     GameRoom (autoridad del lobby y del lienzo)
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
`SESSION_SIGNING_SECRET` configurado. El secreto obsoleto `POC_ACCESS_KEY` fue eliminado. La
Fase 2 no requiere migración D1: el lienzo vive en SQLite del Durable Object.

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
