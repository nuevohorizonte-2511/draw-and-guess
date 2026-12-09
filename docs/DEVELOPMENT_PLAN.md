# Draw & Guess --- Plan de desarrollo y control de calidad

**Versión:** 1.0\
**Fecha:** 4 de diciembre de 2026

## 1. Estrategia

Desarrollar una plataforma completa por entregas verticales. Cada fase
debe terminar con una funcionalidad ejecutable y verificable. No avanzar
basándose únicamente en que OpenCode haya generado archivos.

## 2. Fases

### Fase 0 --- Preparación y prueba de arquitectura

Entregables: - Repositorio Git. - Proyecto React + TypeScript + Vite. -
Worker mínimo. - Durable Object SQLite. - D1 local y remoto. - WebSocket
de prueba con dos navegadores. - Configuración local/producción.

Criterios: - Frontend y Worker se ejecutan localmente. - Se abre
WebSocket. - Dos clientes intercambian mensajes. - Una sala conserva
estado mínimo tras reinicio. - D1 ejecuta una migración.

No iniciar el desarrollo completo hasta validar esta prueba.

**Estado (2026-12-05):** verificada en local y en el preview desplegado,
incluida la hibernación real del Durable Object. El D1 remoto fue creado
y migrado el 2026-12-05. Ver `README.md`.

### Fase 1 --- Perfiles y salas privadas

Entregables: - Perfil de invitado. - Catálogo de avatares. - Crear
sala. - Código de seis caracteres. - Unirse por código/enlace. -
Lobby. - Capacidad máxima 12. - Rol anfitrión. - Expulsión y
transferencia de anfitrión.

Criterios: - 12 jugadores pueden entrar. - El jugador 13 es rechazado. -
Una persona ajena no puede ejecutar acciones de anfitrión. - Dos salas
funcionan aisladas.

**Estado (2026-12-05):** implementada, desplegada y verificada en local y en el
preview. Identidad de invitado con cookie firmada, catálogo de avatares,
creación y búsqueda de salas por código, lobby, capacidad 12, expulsión,
salida, reconexión y transferencia de anfitrión tras 60 s. Las 38 pruebas
unitarias pasan y la suite de integración supera 13 comprobaciones (12
jugadores, rechazo del 13, permisos de anfitrión, cierres 4001/4002,
aislamiento de salas y cookies inválidas). La D1 remota está en
`schema_version = 2`, el preview usa `SESSION_SIGNING_SECRET` y el secreto
obsoleto `POC_ACCESS_KEY` fue eliminado.

Criterios de aceptación cubiertos: 12 jugadores entran, el 13 es rechazado,
un jugador ajeno no puede expulsar y dos salas funcionan aisladas.

### Fase 2 --- Motor Canvas y WebSocket

Entregables: - Canvas lógico. - Pincel. - Colores. - Grosor. -
Borrador. - Limpiar. - Lotes de puntos. - Secuencia de trazos. -
Snapshot y recuperación. - Reconexión.

Criterios: - Todos ven el mismo dibujo. - No se aceptan trazos de
no-dibujantes. - No se aceptan trazos fuera de límites. - La reconexión
recupera el lienzo. - No se transmiten imágenes completas en cada
movimiento.

**Estado (2026-12-05):** implementada y verificada en local. El lienzo
de práctica usa un espacio lógico de 1000 × 600, pincel, colores, grosor,
borrador y limpieza. Durante `WAITING` el anfitrión dibuja y el resto
observa; durante `DRAWING` dibuja el jugador del turno de la Fase 3. El DO
persiste lotes con secuencia, limita el historial a 1200 trazos y sirve
un snapshot al reconectar. Las 55 pruebas unitarias pasan; la integración
con `wrangler dev` supera 12 comprobaciones de lienzo y mantiene las 13
del lobby. Los eventos de trazo no contienen imágenes y ocupan menos de
1 KiB en la prueba.

Criterios de aceptación cubiertos: dibujante y observador ven el mismo
dibujo; los no-dibujantes reciben `FORBIDDEN`; los puntos fuera de
límites reciben `BAD_MESSAGE`; la reconexión recupera el lienzo y la
secuencia; solo se difunden deltas de puntos.

**Verificación en preview (2026-12-05):** desplegada en el Worker
`6e976f0c-47f3-463a-96e3-de85397e34b7`. La suite de integración del
lienzo supera 12/12 comprobaciones también contra el preview.

### Fase 3 --- Partida individual

Entregables: - Estados de partida. - Selección de palabra. -
Temporizador servidor. - Chat. - Respuestas. - Pistas. - Puntuación. -
Cambio de turnos. - Resultados de ronda.

Criterios: - La palabra secreta no se entrega a adivinadores. - El
servidor finaliza el turno aunque el cliente no envíe nada. - Cada
jugador puntúa una vez por turno. - El dibujante no puede responder. -
Las transiciones inválidas son rechazadas.

**Estado (2026-12-06):** implementada y verificada en local. Estados
`WORD_SELECTION`, `DRAWING`, `ROUND_RESULTS` y `MATCH_RESULTS` con
rondas 1/3/5/7 y turnos 30/60/80/100 s. El servidor entrega tres opciones
solo al dibujante, secreta la palabra al resto, revela hasta dos pistas
al 45 % y 75 %, cierra por alarma y puntúa con 100/80/60/40 y bonus del
dibujante (100/50/0). El chat unificado sirve de respuestas durante
`DRAWING`; el dibujante y quien ya acertó solo chatean. Participantes y
reconexión se fijan al iniciar; los ajenos reciben `ROOM_IN_PROGRESS` y
el cierre 4004. Las 73 pruebas unitarias pasan; la integración con
`wrangler dev` supera 22 comprobaciones de partida, 12 de lienzo y 13 de
lobby. El bundle del cliente no incluye el banco de palabras y no se
requiere migración D1.

**Cambio de regla (2026-12-08):** la puntuación fija se sustituye por
`base_orden × rapidez` en los aciertos (base 100/85/70/55; factor 0,4–1,0
según el tiempo restante) y el dibujante recibe el promedio de los puntos
de quienes aciertan. El desempate final pasa a decidirse por número de
aciertos. Motivo: los empates eran frecuentes y adivinar en el último
segundo valía igual que en el primero. Detalle en `PROJECT_SPEC.md` §6.10.1.

**Verificación (2026-12-08):** 102 pruebas unitarias; suite de puntuación
7/7 en local y en el preview (`07e3896c-ddb0-4ede-9ba2-58d3fe234038`);
Fase 4 15/15 y presencia 8/8 sin regresiones.

**Ajuste de partida (2026-12-08):** el turno se cierra en cuanto aciertan
todos los adivinadores conectados, sin esperar al temporizador; los
desconectados no bloquean el cierre. Las palabras elegidas para dibujar se
guardan normalizadas en `game.used_words_json` y no se repiten mientras
queden nuevas; si el pool filtrado se agota, se reciclan con aviso en el
chat. El banco general crece a 360 palabras (40 por categoría) y las
partidas con una o dos palabras disponibles ya no se cancelan: se ofrecen
esas opciones. Verificación: 109 pruebas unitarias y 4/4 comprobaciones de
integración con WebSockets reales en local (cierre con un adivinador
ausente y rotación sin repetición con reciclado).

Criterios de aceptación cubiertos: el secreto no llega a adivinadores
(snapshot filtrado por rol); el servidor cierra el turno y selecciona
palabra sin acción del cliente; cada jugador puntúa una sola vez; el
dibujante no puede responder su palabra; las transiciones inválidas, la
selección de no-dibujantes y la expulsión en partida se rechazan; la
partida bloquea nuevas entradas y permite reconexión de participantes.

**Verificación en preview (2026-12-08):** desplegada en el Worker
`31af6435-5ff1-445b-8025-a46d1046aba4`. La suite de cierre anticipado y
palabras sin repetición supera 4/4 comprobaciones contra el preview. No se
aplicó ninguna migración D1: `game.used_words_json` se crea con
`ensureColumn`.

**Verificación en preview (2026-12-06):** desplegada en el Worker
`70bf244a-b44f-4b46-aa5f-5387025df49f`. La suite de partida supera
22/22 comprobaciones contra el preview y la regresión del lienzo 12/12.
El bundle desplegado no contiene el banco de palabras y no se aplicó
ninguna migración D1.

### Fase 4 --- Equipos y palabras personalizadas

Entregables: - Modo equipos. - Dos equipos. - Asignación automática y
manual. - Puntuación de equipos. - Banco de palabras. - Categorías. -
Dificultad. - Palabras personalizadas. - Importación por texto.

Criterios: - Equipos equilibrados cuando sea posible. - No iniciar con
equipo vacío. - Palabras personalizadas aisladas por sala. - Duplicados
normalizados rechazados. - Configuración validada en servidor.

**Estado (2026-12-07):** implementada y verificada en local. Modos
individual/equipos, asignación manual y automática equilibrada, validación
de equipos no vacíos (`TEAMS_REQUIRED`), rotación intercalada por equipo y
marcador agregado en `GameView.teams` con `winnerTeamIds`. Banco de
palabras con categorías y dificultad derivada de la longitud; filtros
validados en servidor y pool mínimo de tres opciones
(`WORD_POOL_TOO_SMALL`). Palabras de sala en SQLite del DO, aisladas por
sala, visibles solo para el anfitrión en `WAITING`/`MATCH_RESULTS`,
importación por texto, duplicados normalizados rechazados y límite de 100
palabras. Las 92 pruebas unitarias pasan; la integración con `wrangler dev`
supera 15 comprobaciones nuevas (palabras de sala, privacidad, duplicados,
equipos, aislamiento, configuración y puntuación de equipo) además de las
suites anteriores. El bundle del cliente no contiene el banco de palabras.
No se requiere migración D1: `ensureColumn` actualiza los Durable Objects
existentes.

Criterios de aceptación cubiertos: el reparto automático equilibra los
equipos; el servidor impide iniciar con un equipo vacío; las palabras de
sala no se comparten entre salas ni se filtran a adivinadores; los
duplicados normalizados se rechazan; modo, categorías, dificultad y uso de
palabras de sala se validan en el borde del servidor.

**Verificación en preview (2026-12-07):** desplegada en el Worker
`a665df13-12dd-4937-b418-a2733fbce832`. La suite de Fase 4 supera 15/15
comprobaciones contra el preview y el bundle desplegado no contiene el
banco de palabras. No se aplicó ninguna migración D1.

### Incidencia post-Fase 4 --- presencia y reconexión (2026-12-07)

Síntoma reportado: al reconectar, el anfitrión perdía el rol; los
jugadores se veían como desconectados sin estarlo y el dibujo del otro no
aparecía.

Causa: la presencia dependía de la columna `members.connected` y de
eventos de cierre que podían llegar tarde o no llegar; además, el cierre
de un socket anterior borraba la referencia al socket nuevo en el
cliente, de modo que los envíos de trazos se descartaban y la interfaz
mostraba «Desconectado». Sin latido, una conexión medio abierta podía
permanecer muerta más de 60 s y provocar la transferencia del anfitrión.

Corrección: presencia derivada de los sockets vivos del Durable Object;
exclusión de los sockets en cierre; latido `ping`/`pong` con respuesta
automática del runtime; reconexión automática con espera exponencial;
ignorar eventos del socket anterior; y cancelación de la gracia al
reconectar el anfitrión. Se añade `tests/unit/presence.test.ts` y una
suite de integración de 9 comprobaciones (presencia mutua, latido JSON y
`ping` crudo, reconexión sin perder el rol, dibujo visible, varias
pestañas, reconexión dentro de la gracia y transferencia tras 60 s).

Criterios de aceptación: reconectar antes de 60 s conserva el rol; el
cierre de una pestaña antigua no marca desconectado al jugador; los
trazos del dibujante llegan al resto tras reconectar; el anfitrión solo
se transfiere al vencer la gracia y sin conexiones vivas.

**Verificación en preview (2026-12-07):** desplegada en el Worker
`99635838-92e8-4820-b429-1c19c699e64b`. La suite de presencia y
reconexión supera 9/9 comprobaciones contra el preview, incluida la
transferencia real del anfitrión tras la gracia de 60 s, y la suite de
Fase 4 mantiene 15/15. No se aplicó ninguna migración D1.

### Fase 5 --- Perfiles, historial y ranking

Entregables: - Persistencia de partidas. - Estadísticas. - Historial. -
Ranking paginado. - Orden por puntos y victorias. - Prevención de
resultados duplicados. - Reglas mínimas de validez.

Criterios: - Partidas canceladas no cuentan. - Reintentar una
persistencia no duplica puntos. - El ranking coincide con los resultados
registrados. - No se permite modificar estadísticas desde el navegador.

### Fase 6 --- UX, sonido y accesibilidad

Entregables: - Diseño responsive. - Animaciones moderadas. - Indicadores
de conexión. - Efectos de acierto y resultados. - Controles táctiles. -
Estados vacíos y errores. - Accesibilidad básica.

Criterios: - Se puede jugar en móvil y escritorio. - Los controles
principales son accesibles por teclado cuando aplique. - Los sonidos
pueden silenciarse. - La interfaz comunica desconexiones y errores.

**Tablero de partida responsive (2026-12-08):** durante la partida la
sala usa un tablero de dos columnas en escritorio —turno, palabra,
herramientas y lienzo a la izquierda; marcador y chat fijos a la derecha—
y una sola columna en móvil, con el chat antes que el marcador. El alto
del tablero se calcula desde la ventana y el ancho del lienzo a partir de
él, de modo que en escritorio y portátil todo es visible sin deslizar la
página. El código de sala y el botón de salir se compactan en la barra
superior, y jugadores pasa a un desplegable. Verificado con un navegador
real a 1440×900, 1280×720 y 390×844.

### Fase 7 --- Seguridad, rendimiento y publicación

Entregables: - Pruebas de carga. - Pruebas con 12 clientes. - Rate
limits. - Validación de mensajes. - Revisión de secretos. - Migraciones
de producción. - Dominio/subdominio de Cloudflare. - Documentación
operativa.

Criterios: - Prueba completa de partida con 12 participantes. - Prueba
de desconexión y reconexión. - No hay filtración de palabra secreta. -
Uso de recursos medido. - No se activa facturación sin autorización del
propietario.

## 3. Orden de trabajo por tickets

Prioridad alta: 1. Inicializar repo y toolchain. 2. Crear Worker y
Durable Object. 3. Crear D1 y migración inicial. 4. Probar WebSocket. 5.
Crear identidad de invitado. 6. Crear sala y lobby. 7. Implementar
Canvas y eventos de dibujo. 8. Implementar máquina de estados. 9.
Implementar selección y validación de palabras. 10. Implementar
puntuación. 11. Implementar modo equipos. 12. Implementar palabras
personalizadas. 13. Persistir resultados. 14. Implementar ranking. 15.
Pruebas y despliegue.

## 4. Estrategia de pruebas

### Unitarias

-   Normalización de respuestas.
-   Cálculo de puntos.
-   Selección de turnos.
-   Transiciones de estado.
-   Validación de configuración.
-   Asignación de equipos.
-   Generación de código de sala.

### Integración

-   Crear sala.
-   Unirse y salir.
-   Rechazar jugador 13.
-   Conexión WebSocket.
-   Validación de rol.
-   Persistencia de resultados.
-   Idempotencia.
-   Presencia con varios sockets y cierre del socket anterior.
-   Latido `ping`/`pong` y reconexión sin perder el rol.

### Multijugador

-   8, 10 y 12 clientes.
-   Dos salas concurrentes.
-   Dibujo continuo.
-   Varios aciertos simultáneos.
-   Desconexión del dibujante.
-   Desconexión del anfitrión.
-   Reconexión.
-   Finalización por tiempo.

### Seguridad

-   Enviar trazo como no-dibujante.
-   Enviar puntuación falsificada.
-   Enviar palabra secreta desde cliente.
-   Intentar iniciar partida como invitado.
-   Reutilizar requestId.
-   Enviar mensaje enorme.
-   Exceder frecuencia de mensajes.
-   Enumerar códigos de sala.

## 5. Definition of Done

Una tarea se considera terminada cuando: - El comportamiento está
implementado. - El servidor valida las reglas críticas. - Hay pruebas
relevantes. - No rompe funcionalidades existentes. - Los errores se
manejan. - Se revisó el diff. - Se actualizó la documentación si cambió
un contrato. - Se ejecutaron build y tests. - Se creó un commit con
mensaje claro.

## 6. Uso de OpenCode

Trabajar en tareas pequeñas: 1. Leer `AGENTS.md` y documentos de
`docs/`. 2. Revisar el estado actual del repositorio. 3. Proponer plan
breve antes de cambios grandes. 4. Modificar solo los módulos
necesarios. 5. Ejecutar pruebas y build. 6. Explicar archivos
modificados y resultados. 7. No borrar ni reescribir archivos existentes
sin justificación. 8. No introducir dependencias sin explicar su
necesidad. 9. No simular backend ni datos como funcionalidad final. 10.
No avanzar a la siguiente fase si fallan criterios de aceptación.

## 7. Git

-   Rama `main`: versiones estables.
-   Rama de trabajo: `develop` o ramas cortas por funcionalidad, según
    tamaño del equipo.
-   Commits pequeños y descriptivos.
-   No subir secretos, `.dev.vars`, tokens ni credenciales.
-   Etiquetar hitos estables.

Ejemplos: - `chore: initialize React and Worker` -
`feat: create private rooms` - `feat: synchronize drawing strokes` -
`feat: validate guesses on server` -
`test: cover room capacity and reconnection`

## 8. Despliegue y operación

-   Mantener recursos locales separados de producción.
-   Versionar migraciones D1.
-   Probar migraciones sobre base local y preview antes de producción.
-   No ejecutar comandos destructivos sin respaldo y confirmación.
-   Revisar cuotas y consumo.
-   Definir limpieza de salas inactivas.
-   Mantener política de retención para historial.
-   Documentar cómo volver a la última versión estable.

## 9. Riesgos de calendario

No fijar una duración rígida antes de la prueba técnica inicial. La
complejidad principal está en la consistencia de la partida,
sincronización Canvas, reconexión y seguridad. Estimar cada fase después
de cerrar sus pruebas de concepto.
