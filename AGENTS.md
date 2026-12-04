# Instrucciones para agentes de desarrollo --- Draw & Guess

Este repositorio contiene Draw & Guess, un juego web multijugador de
dibujo y adivinanza.

## Antes de modificar código

1.  Lee `README.md`.
2.  Lee `docs/PROJECT_SPEC.md`.
3.  Lee `docs/TECHNICAL_ARCHITECTURE.md`.
4.  Lee `docs/DATA_AND_REALTIME_PROTOCOL.md`.
5.  Lee `docs/DEVELOPMENT_PLAN.md`.
6.  Inspecciona el código y el estado Git actual.
7.  Identifica la fase y los criterios de aceptación que se están
    trabajando.

## Reglas obligatorias

-   No implementar funcionalidades fuera del alcance aprobado sin
    explicar el impacto.
-   No cambiar la arquitectura sin justificarlo y actualizar la
    documentación.
-   El servidor es autoridad para turnos, temporizadores, palabra
    secreta, aciertos y puntuaciones.
-   Nunca enviar la palabra secreta a clientes adivinadores.
-   Nunca aceptar del cliente una puntuación o un indicador `isCorrect`
    como dato confiable.
-   Toda acción debe validar identidad, pertenencia a sala, rol y
    estado.
-   Validar esquemas, tamaños y frecuencia de mensajes.
-   No almacenar cada trazo en D1.
-   No usar el nombre visible como identificador único.
-   No crear dependencias o abstracciones innecesarias.
-   No dejar botones que aparenten funcionar si no tienen implementación
    real.
-   No usar datos mock como si fueran datos reales en producción.
-   No introducir secretos en el repositorio.
-   No ejecutar acciones destructivas o migraciones de producción sin
    aprobación explícita.

## Forma de trabajo

Para cada tarea: 1. Resume el objetivo y archivos afectados. 2. Presenta
un plan breve. 3. Implementa el alcance mínimo completo. 4. Ejecuta
pruebas relacionadas. 5. Ejecuta build/lint disponibles. 6. Revisa el
diff. 7. Informa resultados, limitaciones y siguientes pasos.

No marques una fase como terminada si sus criterios de aceptación no se
cumplen.

## Calidad

-   TypeScript estricto.
-   Funciones pequeñas y responsabilidades claras.
-   Validación en el borde del sistema.
-   Errores con códigos estables.
-   Pruebas para lógica de juego.
-   Accesibilidad básica y responsive.
-   Comentarios para decisiones no obvias, no para repetir el código.

## Seguridad

-   Las credenciales se verifican en Worker.
-   No confiar en `playerId` enviado por el cliente sin derivarlo de una
    sesión verificada.
-   Las acciones de anfitrión requieren autorización.
-   Los mensajes WebSocket se validan en servidor.
-   No registrar tokens ni palabra secreta.
-   No renderizar HTML arbitrario proveniente de usuarios.

## Git

-   No descartar cambios del usuario.
-   No hacer `reset --hard`, `clean -fd`, rebase destructivo ni borrar
    ramas sin autorización.
-   No hacer commit si el usuario no lo ha solicitado o si el flujo
    acordado no lo contempla.
-   Mantener commits pequeños cuando se solicite guardar avances.

## Documentación

Si se modifica un contrato de API, evento WebSocket, esquema D1, regla
de puntuación o estado de juego, actualizar los documentos
correspondientes en `docs/`.
