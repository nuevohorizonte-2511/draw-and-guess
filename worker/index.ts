import { handleCreateRoom, handleRoomLookup, handleRoomSocket } from "./api/rooms";
import { handleAvatars, handleSession } from "./api/session";
import { errorResponse, jsonResponse } from "./http";

export { GameRoom } from "./durable-objects/GameRoom";

const ROOM_PATH = /^\/api\/rooms\/([^/]+)(\/ws)?$/;

async function handleHealth(env: Env): Promise<Response> {
  try {
    const row = await env.DB.prepare("SELECT value FROM schema_meta WHERE key = ?")
      .bind("schema_version")
      .first<{ value: string }>();

    return jsonResponse({ ok: true, schemaVersion: row?.value ?? null, serverTime: Date.now() });
  } catch (error) {
    console.error("Health check failed", error);
    return jsonResponse({ ok: false, schemaVersion: null }, { status: 503 });
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith("/api/")) {
      return errorResponse(404, "NOT_FOUND", "Ruta no encontrada.");
    }

    if (pathname === "/api/health") {
      if (request.method !== "GET") {
        return errorResponse(405, "METHOD_NOT_ALLOWED", "Método no permitido.");
      }
      return handleHealth(env);
    }

    if (pathname === "/api/avatars") {
      if (request.method !== "GET") {
        return errorResponse(405, "METHOD_NOT_ALLOWED", "Método no permitido.");
      }
      return handleAvatars();
    }

    if (pathname === "/api/session") {
      return handleSession(request, env);
    }

    if (pathname === "/api/rooms") {
      return handleCreateRoom(request, env);
    }

    const match = ROOM_PATH.exec(pathname);
    if (match !== null) {
      let rawCode: string;
      try {
        rawCode = decodeURIComponent(match[1] ?? "");
      } catch {
        return errorResponse(404, "ROOM_NOT_FOUND", "Esa sala no existe o ya está cerrada.");
      }
      return match[2] === "/ws"
        ? handleRoomSocket(request, env, rawCode)
        : handleRoomLookup(request, env, rawCode);
    }

    return errorResponse(404, "NOT_FOUND", "Ruta no encontrada.");
  },
} satisfies ExportedHandler<Env>;
