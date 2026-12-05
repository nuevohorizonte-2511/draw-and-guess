# Draw & Guess

Juego web privado multijugador de dibujo y adivinanza.

## Estado

**Fase 0 verificada en local y en un preview desplegado.** El repositorio contiene la base
React + TypeScript + Vite, el Worker, un Durable Object con SQLite, D1 local y remoto, y una
prueba técnica de WebSocket. La lógica del juego todavía no está implementada.

- Fase 0: entorno y prueba de arquitectura — verificada, incluida la hibernación real del DO.
- Fase 1: perfiles y salas privadas — siguiente.

Preview temporal de la POC, protegido por clave:

```text
https://draw-and-guess-2511.iasdnuevohorizonte2511.workers.dev
```

La clave vive en el secreto `POC_ACCESS_KEY` (no está en el repositorio) y se introduce en la
pantalla o con `?key=…`. La POC se retira en la Fase 1.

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
cuando cambien los bindings. `.dev.vars` es local, está ignorado por Git y contiene la clave
`POC_ACCESS_KEY` de desarrollo (`dev-local-key`).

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

## Prueba técnica de la Fase 0

La página principal es una POC temporal, no una pantalla del juego.

Local:

1. Ejecuta `npm.cmd run dev`.
2. Abre `http://localhost:5173` en dos pestañas.
3. Introduce la clave local `dev-local-key` (`.dev.vars`) y pulsa **Conectar**.
4. Envía un mensaje desde una pestaña: debe aparecer en las dos.
5. Pulsa **Incrementar contador** y después **Leer estado persistido**.
6. Detén el servidor, vuelve a arrancarlo y lee el estado: el contador se conserva.

Desplegado: abre la URL del preview con `?key=<clave>` o introduce la clave a mano.

Resultados verificados:

- Dos clientes intercambian mensajes.
- 12 clientes conectados a la vez reciben la misma difusión (latencia de servidor ~8 ms).
- El contador del Durable Object sobrevive al reinicio del servidor de desarrollo.
- La alarma del DO se ejecuta y difunde `POC_TICK`.
- D1 local aplica `0001_init.sql` y `schema_version = 1`.
- D1 remota creada en la región ENAM, migración aplicada y `schema_version = 1` verificada.
- `vite preview` sirve el build en `workerd`.
- **Hibernación real del DO verificada en el preview** (2026-12-05): dos WebSockets siguieron
  abiertos durante 89 s mientras el Durable Object se evictaba y reanudaba tres veces
  (`instanceId` distinto en cada reanudación), `clientCount` se mantuvo en 2 y los ecos y las
  alarmas siguieron llegando después de cada evicción.
- La POC desplegada lee la D1 remota y responde 404 sin la clave correcta.

Limitaciones conocidas:

- La evicción del DO no se puede forzar en local; se comprobó en el preview con la marca
  `instanceId`.
- La POC no tiene autenticación, roles ni rate limiting: solo una clave compartida. No debe
  quedarse publicada más allá de la validación de la Fase 0.

## Estructura

```text
docs/                  Especificación, arquitectura, protocolo y plan
migrations/            Migraciones D1 versionadas
shared/                Tipos y validadores compartidos (solo DTOs públicos)
src/                   Aplicación React
  features/poc/        Página temporal de la Fase 0
worker/                Worker y Durable Object
  api/                 Rutas HTTP y guarda temporal de la POC
  durable-objects/     GameRoom
tests/unit/            Pruebas unitarias
```

## Migraciones D1

Las migraciones viven en `migrations/` y se aplican en orden. En local:
`npm.cmd run db:migrate:local`. En remoto: `npm.cmd run db:migrate:remote` (acción real sobre la
base de la cuenta). La base remota `draw-and-guess-db` ya existe en la región ENAM y tiene
aplicada `0001_init.sql`. Revisar cada migración antes de aplicarla en remoto.

## Despliegue

El Worker desplegado se llama `draw-and-guess-2511` y usa
`https://draw-and-guess-2511.iasdnuevohorizonte2511.workers.dev`. El subdominio
`iasdnuevohorizonte2511.workers.dev` pertenece a la cuenta; `draw-and-guess.workers.dev` ya
estaba ocupado, por eso el nombre del Worker lleva sufijo.

```powershell
npm.cmd exec -- wrangler secret put POC_ACCESS_KEY   # primera vez o al rotar la clave
npm.cmd run deploy
```

Sin `POC_ACCESS_KEY`, todas las rutas `/api/poc/*` responden 404: el despliegue falla cerrado.
Antes de publicar algo más que la POC hay que retirar `/api/poc/*`, poner `POC_ENABLED` a
`"false"` y revisar cuotas y límites de la cuenta.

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
