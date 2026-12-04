const ROOM_PATH = /^\/api\/poc\/rooms\/([A-Za-z0-9_-]{1,64})(\/ws|\/state|\/counter)?$/;

/**
 * Rutas de la prueba técnica de la Fase 0.
 * El Worker valida `POC_ENABLED` antes de llamar a este módulo.
 */
export async function handlePocRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/api/poc/health") {
    return handleHealth(env);
  }

  const match = ROOM_PATH.exec(url.pathname);
  if (match === null) {
    return Response.json({ error: "POC_NOT_FOUND" }, { status: 404 });
  }

  const roomKey = match[1];
  const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(roomKey));
  return stub.fetch(request);
}

async function handleHealth(env: Env): Promise<Response> {
  try {
    const row = await env.DB.prepare("SELECT value FROM schema_meta WHERE key = ?")
      .bind("schema_version")
      .first<{ value: string }>();

    return Response.json({
      ok: true,
      schemaVersion: row?.value ?? null,
      serverTime: Date.now(),
    });
  } catch (error) {
    console.error("POC health check failed", error);
    return Response.json(
      { ok: false, schemaVersion: null, serverTime: Date.now() },
      { status: 503 },
    );
  }
}
