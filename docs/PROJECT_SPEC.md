# Draw & Guess --- Especificación funcional del producto

**Versión:** 1.0\
**Fecha:** 4 de diciembre de 2026\
**Estado:** Documento base para desarrollo; las secciones 6.6--6.10 reflejan la
partida individual implementada en la Fase 3\
**Nombre:** Draw & Guess (provisional)

## 1. Propósito

Construir una aplicación web multijugador de dibujo y adivinanza,
inspirada en la categoría de juegos de Pinturillo 2 y Skribbl.io, con
identidad visual propia. Los participantes crean o se unen a salas
privadas, dibujan palabras por turnos y obtienen puntos al adivinarlas.

El producto debe ser accesible desde navegadores modernos de escritorio
y móvil, sin instalación ni pago obligatorio por parte de los jugadores.

## 2. Decisiones aprobadas

  Área                      Decisión
  ------------------------- -------------------------------------------------------
  Modalidad                 Salas privadas únicamente en la primera versión
  Capacidad                 8 a 12 jugadores por sala
  Estilo                    Moderno, colorido y responsive
  Alcance                   Producto funcional completo por entregas
  Equipos                   Modo opcional de dos equipos
  Ranking                   Ranking global persistente
  Avatares                  Catálogo prediseñado; sin subir imágenes inicialmente
  Palabras                  Banco general y palabras personalizadas por sala
  Identidad                 Invitados sin registro obligatorio
  Idioma inicial            Español
  Despliegue objetivo       Cloudflare
  Repositorio               Un único repositorio Git
  Asistente de desarrollo   OpenCode

## 3. Objetivos del producto

1.  Permitir crear una sala privada y compartirla mediante
    código/enlace.
2.  Permitir que entre 8 y 12 jugadores participen simultáneamente.
3.  Sincronizar trazos de dibujo y eventos de juego en tiempo real.
4.  Controlar desde el servidor los turnos, el tiempo, la palabra
    secreta y la puntuación.
5.  Permitir partidas individuales y por equipos.
6.  Admitir palabras personalizadas por sala.
7.  Mantener perfiles de invitado, estadísticas e historial de
    resultados.
8.  Ofrecer ranking global basado en partidas válidas.
9.  Mantener la operación dentro de los límites gratuitos mientras el
    uso lo permita, sin prometer gratuidad ilimitada.

## 4. Fuera del alcance inicial

-   Salas públicas o emparejamiento automático.
-   Chat de voz o videollamada.
-   Aplicaciones nativas para Android/iOS.
-   Subida de imágenes de avatar.
-   Mensajes privados entre usuarios.
-   Mercado de cosméticos o pagos.
-   Moderación automatizada avanzada.
-   Torneos programados y temporadas competitivas.
-   Inicio de sesión social obligatorio.

Estas funciones podrán evaluarse en versiones futuras, sin comprometer
la arquitectura inicial.

## 5. Tipos de usuario y permisos

### 5.1 Invitado

-   Accede con un nombre y avatar.
-   Puede crear o unirse a una sala.
-   Puede dibujar cuando el servidor le asigna el turno.
-   Puede enviar respuestas en el chat.
-   Puede consultar su perfil y ranking.
-   No puede modificar puntuaciones ni reglas de la sala.

### 5.2 Anfitrión

Además de las capacidades de invitado: - Crea la sala. - Configura las
reglas antes de iniciar. - Inicia la partida. - Expulsa participantes. -
Asigna equipos o permite asignación automática. - Administra las
palabras personalizadas. - Puede cerrar la sala.

El anfitrión no obtiene privilegios para alterar resultados ni revelar
la palabra secreta.

### 5.3 Servidor

Es la autoridad final: - Valida identidad, sala y permisos. - Controla
la máquina de estados. - Controla el temporizador. - Elige y protege la
palabra secreta. - Valida respuestas. - Calcula puntuaciones. - Persiste
resultados. - Controla límites de mensajes y acciones.

## 6. Flujos funcionales

### 6.1 Inicio y perfil de invitado

1.  El usuario abre la aplicación.
2.  Introduce un nombre visible.
3.  Selecciona un avatar prediseñado.
4.  El cliente obtiene o reutiliza una identidad de invitado.
5.  El servidor valida el nombre y emite una credencial de sesión.
6.  El usuario llega al inicio del juego.

La identidad no debe depender únicamente de un nombre visible. Los
nombres pueden repetirse; el identificador interno será único.

**Limitación aceptada:** si el usuario borra los datos del navegador o
cambia de dispositivo, no se garantiza recuperar el perfil. La
vinculación de cuentas queda para una versión posterior.

### 6.2 Crear sala

1.  El anfitrión solicita crear una sala.
2.  El servidor genera un código aleatorio no predecible de seis
    caracteres, evitando caracteres confusos.
3.  Se crea una instancia de sala.
4.  El creador queda registrado como anfitrión.
5.  Se devuelve el código y el enlace de invitación.
6.  La sala queda en estado `WAITING`.

El código no sustituye la autorización: cada acción debe validar que el
jugador pertenece a la sala.

### 6.3 Unirse a sala

1.  El usuario introduce el código o abre el enlace.
2.  El servidor comprueba que la sala existe, está abierta y no alcanzó
    el límite.
3.  Comprueba que el jugador no está duplicado en la sala.
4.  Añade al participante y notifica a los demás.
5.  El nuevo jugador recibe el estado público actual de la sala.

No se permitirá entrar a mitad de una partida en la primera versión. Si
se decide permitir espectadores posteriormente, se añadirá como rol
separado.

### 6.4 Lobby

El lobby muestra: - Código y botón para copiar invitación. - Lista de
participantes y estado de conexión. - Avatar y nombre. - Indicador de
anfitrión. - Configuración de partida. - Equipos, si están activados. -
Botón de iniciar visible solo para el anfitrión. - Mensajes de
validación cuando no se cumplan las condiciones.

La partida solo podrá iniciar con al menos 2 participantes; el objetivo
operativo es 8--12. Se recomienda que el anfitrión pueda iniciar con
menos de 8 para pruebas privadas.

### 6.5 Configuración de partida

Valores implementados en el lobby (validados por el servidor): - Rondas:
1, 3, 5 o 7. - Tiempo por turno: 30, 60, 80 o 100 segundos. - Opciones de
palabra: 3. - Dificultad: cualquiera, fácil, normal o difícil. - Modo:
individual o equipos. - Equipos: dos equipos equilibrados. - Categorías:
selección múltiple sobre el banco general. - Palabras personalizadas:
desactivadas, solo palabras de sala o mezcladas con el banco general.

El servidor valida todos los valores permitidos. No confiar en los valores
enviados por el navegador. Los clientes antiguos que omitan los campos
nuevos reciben los valores por defecto; un `null` explícito se rechaza.

### 6.6 Selección de palabra

1.  El servidor determina el dibujante según el orden de turnos.
2.  El servidor selecciona las opciones disponibles.
3.  Solo el dibujante recibe las palabras completas.
4.  Los demás reciben la longitud y las pistas públicas permitidas.
5.  Si el dibujante no elige dentro del plazo, el servidor selecciona
    una opción automáticamente.

La palabra y sus variantes aceptadas nunca se enviarán a los clientes
que adivinan.

**Fase 3 implementada:** tres opciones, selección de 15 s y elección
automática de la primera opción si el dibujante no responde. Solo el
dibujante recibe `wordOptions` y la palabra completa; los adivinadores
reciben longitud, categoría y máscara.

**Sin repetición en la misma partida (2026-12-08):** el servidor guarda en
`game.used_words_json` la forma normalizada de cada palabra elegida para
dibujar. Los turnos siguientes construyen sus opciones solo con palabras
no usadas. Si el pool filtrado se agota antes de completar los turnos, se
reciclan las palabras y se avisa en el chat; mientras queden palabras
nuevas no se repite ninguna. Si solo quedan una o dos, se ofrecen esas en
lugar de cancelar la partida.

### 6.7 Dibujo

Herramientas iniciales: - Lápiz. - Borrador. - Selector de color. -
Grosor del trazo. - Deshacer último trazo propio (si la política de
sincronización lo permite). - Limpiar lienzo (acción validada por
servidor). - Indicador de palabra y temporizador.

El Canvas tendrá coordenadas normalizadas respecto a un lienzo lógico
para que los trazos se reproduzcan correctamente en distintas
dimensiones de pantalla.

El servidor aceptará eventos de dibujo únicamente del dibujante activo.
Los lotes tendrán límites de tamaño, cantidad de puntos y frecuencia.

**Fase 2 implementada como lienzo de práctica.** Mientras la sala está en
`WAITING`, el anfitrión dibuja y el resto observa; durante `DRAWING`,
dibuja el jugador del turno (Fase 3). Lienzo lógico 1000 × 600, pincel,
ocho colores, grosor 1–32, borrador y limpiar. Todavía no hay deshacer,
formas ni relleno. Los trazos se agrupan por lotes, se validan en servidor
y se guardan de forma efímera en SQLite del Durable Object (máximo 1200)
para recuperarlos al reconectar.

### 6.8 Chat y respuestas

-   El chat permite enviar respuestas y mensajes breves.
-   Las respuestas se normalizan en el servidor.
-   Se comparan con la palabra y sus alias autorizados.
-   Se toleran diferencias de mayúsculas, espacios repetidos y tildes
    cuando la configuración lo permita.
-   No se deben aceptar coincidencias aproximadas demasiado permisivas.
-   Una respuesta correcta se registra una sola vez por jugador y turno.
-   Los jugadores que ya acertaron no pueden seguir enviando respuestas
    para puntuar en ese turno.
-   El dibujante no puede adivinar su propia palabra.
-   El chat no debe revelar la respuesta antes de que se cierre la
    ronda.

Se recomienda separar mensajes de chat normales y eventos de respuesta
para facilitar la moderación y el control de puntuación.

**Fase 3 implementada:** un único `CHAT_MESSAGE` actúa como chat o
respuesta. Durante `DRAWING`, los adivinadores compiten escribiendo; el
dibujante y quien ya acertó solo chatean. El servidor normaliza, decide
el `kind` (`chat`, `guess`, `correct`, `system`) y registra un acierto por
jugador y turno.

**Cierre anticipado (2026-12-08):** cuando todos los adivinadores
conectados han acertado, el servidor cierra el turno de inmediato sin
esperar al temporizador. Los jugadores desconectados no bloquean el
cierre; si se desconecta el último adivinador pendiente, el turno se
cierra en ese momento.

### 6.9 Pistas

-   Mostrar inicialmente la cantidad de letras.
-   Revelar letras de forma gradual según hitos de tiempo.
-   No revelar todas las letras antes de que termine el turno.
-   La política de espacios, guiones y palabras compuestas debe
    definirse en el módulo de palabras.

**Fase 3 implementada:** se muestran la longitud y la categoría; se
revelan como máximo dos letras (nunca todas) al 45 % y 75 % del turno
mediante alarmas del Durable Object.

### 6.10 Puntuación inicial

Valores de partida para pruebas, sujetos a balance: - Primer acierto:
100 puntos. - Segundo acierto: 80 puntos. - Tercer acierto: 60 puntos. -
Aciertos posteriores: 40 puntos. - Dibujante si al menos una persona
acierta: 50 puntos. - Dibujante si todos los adivinadores aciertan: 100
puntos.

Reglas: - Cada jugador puede recibir puntos por acertar una sola vez por
turno. - Los puntos se calculan exclusivamente en el servidor. - El modo
equipos suma los puntos individuales válidos al equipo
correspondiente. - Los puntos del dibujante no deben duplicarse por cada
acierto. - El servidor registra un resumen inmutable de la ronda.

**Fase 3 implementada:** el servidor calcula los puntos, impide puntuar dos
veces por turno y guarda el resumen efímero de ronda en el Durable Object.
La persistencia en D1 y el ranking corresponden a la Fase 5.

### 6.10.1 Puntuación por orden y rapidez (2026-12-08)

La regla fija anterior hacía muy fáciles los empates y no distinguía entre
adivinar en el primer segundo y en el último. Reglas actuales:

-   **Adivinador:** `puntos = base_orden × factor_tiempo`.
    -   `base_orden`: 1.º 100, 2.º 85, 3.º 70, 4.º y siguientes 55.
    -   `factor_tiempo`: entre 0,4 (tiempo agotado) y 1,0 (turno recién
        empezado), proporcional al tiempo restante del turno.
    -   El redondeo se hace con enteros (milésimas) para evitar sesgos de
        coma flotante.
-   **Dibujante:** promedio de los puntos que obtuvieron los adivinadores
    ese turno, redondeado y con máximo 100. No recibe puntos si nadie
    acierta.
-   **Desempate final:** a igualdad de puntos gana quien tenga más
    aciertos; si persiste, es un empate real.
-   El aviso de acierto en el chat muestra los puntos obtenidos.

Ejemplos con turno de 80 s:

  Situación                        Puntos
  ------------------------------ ---------
  Primer acierto a los 8 s               94

  Segundo acierto a los 20 s             72

  Tercer acierto a los 40 s              49

  Primer acierto a los 72 s              46

  Quinto acierto en el último segundo    22

  Dibujante con aciertos 94-72-49        72

**Implementado:** `scoreForGuess` y `scoreForDrawer` en `shared/game.ts`.
El servidor guarda los puntos de cada acierto del turno en la tabla
`turn_guesses` del Durable Object y los borra al empezar y al cerrar cada
turno; nunca se aceptan puntos del cliente.

**Verificación en preview (2026-12-08):** desplegado en el Worker
`07e3896c-ddb0-4ede-9ba2-58d3fe234038`. La suite de puntuación supera
7/7 contra el preview (primer acierto 100, segundo 79, dibujante 90) y no
se aplicó ninguna migración D1.

### 6.11 Modo equipos

-   Dos equipos.
-   Asignación automática equilibrada o manual por el anfitrión.
-   No se permite iniciar con equipos vacíos.
-   Se alternan dibujantes respetando la rotación de participantes.
-   Los puntos individuales se agregan al acumulado del equipo.
-   El resultado final muestra clasificación individual y de equipos.

La regla exacta de rotación debe garantizar oportunidades comparables
para ambos equipos. Se documentará y probará antes de considerarla
definitiva.

**Fase 4 implementada:** el anfitrión asigna equipos manualmente o usa el
reparto automático, que alterna y equilibra. Al iniciar, el servidor
conserva los equipos manuales, completa los huecos en el equipo con menos
jugadores y exige al menos un participante conectado por equipo; si no,
responde `TEAMS_REQUIRED`. Los participantes se intercalan por equipo para
alternar dibujantes. El marcador individual no cambia; `GameView.teams`
agrega puntos y `winnerTeamIds` identifica al equipo ganador. La
configuración de equipos solo se edita en `WAITING` o `MATCH_RESULTS`.

### 6.12 Palabras personalizadas

El anfitrión puede: - Añadir una palabra. - Pegar una lista separada por
líneas o comas. - Eliminar palabras antes de iniciar. - Activar o
desactivar el conjunto. - Elegir si se mezclan con palabras generales.

Validaciones: - Longitud mínima y máxima. - Eliminar espacios al inicio
y al final. - Rechazar duplicados tras normalización. - Limitar cantidad
de palabras por sala. - Rechazar contenido ofensivo o datos personales
evidentes mediante controles básicos y reportes. - No aceptar HTML ni
ejecutar contenido introducido por usuarios. - Las palabras de la sala
no se comparten con otras salas.

**Fase 4 implementada:** las palabras se guardan en SQLite del Durable
Object, en la tabla `room_words`, aisladas por sala. El anfitrión las
añade una a una o importa un texto separado por líneas o comas; el cliente
las envía como `CUSTOM_WORDS_ADD` (máximo 50 por mensaje) y el servidor
normaliza antes de rechazar duplicados con `DUPLICATE_WORD`. Se admiten
entre 2 y 40 letras, tildes, eñes, apóstrofos y guiones; se rechazan HTML,
dígitos y caracteres de control. El límite es de 100 palabras por sala
(`WORD_LIMIT_REACHED`). Solo el anfitrión recibe `customWords` mientras la
sala está en `WAITING` o `MATCH_RESULTS`; los invitados y los clientes
durante la partida no reciben el banco de sala. Los modos son `off`,
`only` y `mixed`. Los filtros de categoría y dificultad se aplican al banco
general; las palabras de sala se usan según su modo.

### 6.13 Fin de ronda y partida

Al terminar un turno: 1. El servidor detiene la recepción de respuestas
y trazos. 2. Revela la palabra a todos. 3. Calcula y publica el resumen
de ronda. 4. Actualiza los marcadores. 5. Pasa al siguiente turno o
ronda. 6. Al completar la partida, genera el resultado final. 7.
Persiste el resultado en D1 una sola vez. 8. Actualiza estadísticas y
ranking mediante una operación idempotente.

El anfitrión podrá cancelar una partida. Las partidas canceladas no se
contabilizan en ranking.

### 6.14 Ranking

Clasificaciones iniciales: - Puntos acumulados. - Victorias. - Partidas
finalizadas. - Porcentaje de aciertos.

Se debe evitar premiar el abandono o la creación repetida de partidas
artificiales. El ranking solo considera partidas que cumplen reglas
mínimas de validez. Se deben definir umbrales de participantes y
duración antes del lanzamiento público.

## 7. Requisitos no funcionales

-   Responsive para escritorio, tablet y móvil.
-   Navegadores modernos con soporte WebSocket y Canvas 2D.
-   Interfaz en español.
-   Tiempo del juego autoritativo en servidor.
-   Recuperación de estado tras reconexión.
-   Aislamiento entre salas.
-   Validación de mensajes y límites de frecuencia.
-   Errores visibles y comprensibles.
-   No almacenar trazos históricos salvo necesidad explícita. El lienzo
    de la Fase 2 es efímero: vive en SQLite del DO, con tope de 1200
    trazos, y se borra al limpiar o cerrar la sala; nunca se escribe en
    D1.
-   No registrar la palabra secreta en logs de cliente.
-   Accesibilidad básica: contraste, foco visible, etiquetas y controles
    táctiles.
-   Telemetría mínima sin datos personales innecesarios.

## 8. Criterios de aceptación global

El producto no se considera listo hasta que: 1. 12 participantes puedan
completar una partida de prueba. 2. Un jugador número 13 sea rechazado
correctamente. 3. Los trazos se sincronicen en orden razonable y sin
duplicaciones. 4. La palabra secreta no se filtre a clientes
adivinadores. 5. Los puntos se calculen únicamente en servidor. 6. La
desconexión y reconexión recuperen el estado permitido. 7. El modo
equipos calcule correctamente el total. 8. Las palabras personalizadas
queden aisladas por sala. 9. El ranking no acepte dos veces el mismo
resultado. 10. Se prueben límites de uso y errores del plan gratuito.

## 9. Riesgos y decisiones pendientes

-   La gratuidad depende de límites de proveedores y puede cambiar.
-   La identidad de invitado no garantiza recuperación entre
    dispositivos.
-   El ranking público puede ser manipulado mediante cuentas múltiples;
    se requiere mitigación y no prometer resistencia absoluta al fraude.
-   La moderación de nombres y palabras necesita reglas claras.
-   El rendimiento de WebSocket depende de frecuencia y tamaño de
    mensajes.
-   La rotación de dibujantes en modo equipos requiere pruebas de
    equidad.
-   La disponibilidad del servicio no equivale a SLA empresarial.

## 10. Principio de desarrollo

Implementar por fases verticales: cada fase debe entregar una
funcionalidad comprobable de extremo a extremo. No crear pantallas
desconectadas del backend ni simular funcionalidades como si estuvieran
terminadas.
