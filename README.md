# Draw & Guess

Juego web privado multijugador de dibujo y adivinanza.

## Estado

**Fase 0 verificada en local.** El repositorio contiene la base React + TypeScript + Vite, el
Worker, un Durable Object con SQLite, D1 local y remoto, y una prueba técnica de WebSocket. La
lógica del juego todavía no está implementada.

- Fase 0: entorno y prueba de arquitectura — verificada en local.
- Fase 1: perfiles y salas privadas — siguiente.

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
npm.cmd run cf-typegen
npm.cmd run db:migrate:local
```

`cf-typegen` genera `worker-configuration.d.ts` a partir de `wrangler.jsonc`. Hay que repetirlo
cuando cambien los bindings.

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

## Prueba técnica de la Fase 0

La página principal es una POC temporal, no una pantalla del juego.

1. Ejecuta `npm.cmd run dev`.
2. Abre `http://localhost:5173` en dos pestañas.
3. Pulsa **Conectar** en ambas.
4. Envía un mensaje desde una pestaña: debe aparecer en las dos.
5. Pulsa **Incrementar contador** y después **Leer estado persistido**.
6. Detén el servidor, vuelve a arrancarlo y lee el estado: el contador se conserva.

Resultados verificados:

- Dos clientes intercambian mensajes.
- 12 clientes conectados a la vez reciben la misma difusión (latencia de servidor ~8 ms).
- El contador del Durable Object sobrevive al reinicio del servidor de desarrollo.
- La alarma del DO se ejecuta y difunde `POC_TICK`.
- D1 local aplica `0001_init.sql` y `schema_version = 1`.
- D1 remota creada en la región ENAM, migración aplicada y `schema_version = 1` verificada.
- `vite preview` sirve el build en `workerd`.

Limitaciones conocidas:

- La evicción/hibernación real del DO no se puede forzar en local. Se valida el uso de la
  Hibernation API y la persistencia por reinicio; la comprobación definitiva requiere un preview
  desplegado.
- La POC no tiene autenticación, rate limiting ni validación de rol. No debe publicarse con
  `POC_ENABLED=true`.
- La D1 remota existe y está migrada, pero la POC todavía no se ha desplegado.

## Estructura

```text
docs/                  Especificación, arquitectura, protocolo y plan
migrations/            Migraciones D1 versionadas
shared/                Tipos y validadores compartidos (solo DTOs públicos)
src/                   Aplicación React
  features/poc/        Página temporal de la Fase 0
worker/                Worker y Durable Object
  api/                 Rutas HTTP
  durable-objects/     GameRoom
tests/unit/            Pruebas unitarias
```

## Migraciones D1

Las migraciones viven en `migrations/` y se aplican en orden. En local:
`npm.cmd run db:migrate:local`. En remoto: `npm.cmd run db:migrate:remote` (acción real sobre la
base de la cuenta). La base remota `draw-and-guess-db` ya existe en la región ENAM y tiene
aplicada `0001_init.sql`. Revisar cada migración antes de aplicarla en remoto.

## Despliegue

El despliegue todavía no forma parte de la Fase 0. La D1 remota y sus migraciones ya están
listas. Antes de publicar hay que:

1. Poner `POC_ENABLED` a `"false"` o retirar las rutas `/api/poc/*`.
2. Configurar el subdominio `workers.dev` o un dominio propio.
3. Ejecutar `npx.cmd wrangler deploy`.
4. Revisar cuotas y límites de la cuenta.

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
