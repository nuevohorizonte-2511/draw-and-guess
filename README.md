# Draw & Guess

Juego web privado multijugador de dibujo y adivinanza.

## Estado

**Fase 0 verificada en local y en el preview. Fase 1 implementada, desplegada y verificada en
local y en el preview.** El repositorio contiene React + TypeScript + Vite, el Worker, Durable
Objects con SQLite, D1 y el lobby en tiempo real de la Fase 1. La lógica de partida (dibujo,
palabras y puntuación) todavía no está implementada.

- Fase 0: entorno y prueba de arquitectura — verificada, incluida la hibernación real del DO.
- Fase 1: perfiles y salas privadas — desplegada y verificada en local y en el preview.
- Fase 2: motor Canvas y WebSocket — siguiente.

Preview de la Fase 1:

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

## Probar la Fase 1 en local

1. Ejecuta `npm.cmd run dev` y abre `http://localhost:5173`.
2. Elige un nombre y un avatar; pulsa **Guardar perfil**.
3. Pulsa **Crear sala** y copia el código de seis caracteres.
4. Abre la sala en otra pestaña o navegador, guarda otro perfil y únete con el código.
5. Comprueba que ambos aparecen en el lobby y que el anfitrión puede expulsar.
6. Cierra la pestaña del anfitrión y espera 60 s: el jugador conectado más antiguo hereda el rol.
7. Pulsa **Salir de la sala** para abandonar sin cerrar la sesión.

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

Limitaciones conocidas:

- La evicción del DO no se puede forzar en local; se comprobó en el preview de la Fase 0.
- Cerrar la pestaña sin pulsar **Salir de la sala** deja al jugador como desconectado y conserva
  su sitio hasta que la sala se cierra por inactividad; es el precio de permitir reconexión.
- El dibujo, las palabras y la puntuación pertenecen a fases posteriores.

## Estructura

```text
docs/                  Especificación, arquitectura, protocolo y plan
migrations/            Migraciones D1 versionadas
shared/                Tipos y validadores compartidos (DTOs públicos)
src/                   Aplicación React
  components/          Componentes reutilizables (avatar)
  features/profile/    Sesión y formulario de perfil
  lib/                 Cliente HTTP y router
  pages/               Inicio y lobby
worker/                Worker y Durable Object
  api/                 Sesión, salas y rate limiting
  auth/                Cookie firmada y jugador actual
  durable-objects/     GameRoom (autoridad del lobby)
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

La Fase 1 ya está publicada con la migración `0002` aplicada en la D1 remota y el secreto
`SESSION_SIGNING_SECRET` configurado. El secreto obsoleto `POC_ACCESS_KEY` fue eliminado.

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
