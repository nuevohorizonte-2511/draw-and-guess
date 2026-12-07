import {
  generateRoomCode,
  normalizeRoomCode,
  ROOM_CODE_COLLISION_RETRIES,
} from "../../shared/room-code";
import { requirePlayer } from "../auth/current-player";
import { errorResponse, jsonResponse } from "../http";
import { clientKey, consumeRateLimit } from "./rate-limit";

const CREATE_LIMIT = 5;
const LOOKUP_LIMIT = 30;
const WINDOW_MS = 60_000;

interface RoomRow {
  id: string;
  code: string;
  status: string;
}

function roomStub(env: Env, roomId: string): DurableObjectStub {
  return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(roomId));
}

export async function handleCreateRoom(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Método no permitido.");
  }

  const player = await requirePlayer(request, env);
  if (player === null) return errorResponse(401, "UNAUTHORIZED", "No hay una sesión válida.");

  if (!consumeRateLimit(clientKey(request, "room-create"), CREATE_LIMIT, WINDOW_MS)) {
    return errorResponse(429, "RATE_LIMITED", "Has creado demasiadas salas. Espera un momento.");
  }

  const now = Date.now();
  let roomId: string | null = null;
  let code: string | null = null;

  for (let attempt = 0; attempt < ROOM_CODE_COLLISION_RETRIES; attempt += 1) {
    const candidateCode = generateRoomCode();
    const candidateId = crypto.randomUUID();
    const result = await env.DB.prepare(
      `INSERT INTO rooms (id, code, host_player_id, status, created_at, last_activity_at)
       VALUES (?, ?, ?, 'open', ?, ?)
       ON CONFLICT(code) DO NOTHING`,
    )
      .bind(candidateId, candidateCode, player.id, now, now)
      .run();

    if ((result.meta.changes ?? 0) > 0) {
      roomId = candidateId;
      code = candidateCode;
      break;
    }
  }

  if (roomId === null || code === null) {
    return errorResponse(503, "CODE_UNAVAILABLE", "No se pudo generar un código de sala.");
  }

  const initResponse = await roomStub(env, roomId).fetch("https://room.internal/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomId, code, hostPlayerId: player.id }),
  });

  if (!initResponse.ok) {
    await env.DB.prepare("UPDATE rooms SET status = 'closed', closed_at = ? WHERE id = ?")
      .bind(Date.now(), roomId)
      .run();
    return errorResponse(503, "ROOM_INIT_FAILED", "No se pudo inicializar la sala.");
  }

  return jsonResponse({ room: { id: roomId, code } }, { status: 201 });
}

export async function handleRoomLookup(
  request: Request,
  env: Env,
  rawCode: string,
): Promise<Response> {
  if (request.method !== "GET") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Método no permitido.");
  }

  const player = await requirePlayer(request, env);
  if (player === null) return errorResponse(401, "UNAUTHORIZED", "No hay una sesión válida.");

  if (!consumeRateLimit(clientKey(request, "room-lookup"), LOOKUP_LIMIT, WINDOW_MS)) {
    return errorResponse(429, "RATE_LIMITED", "Demasiadas búsquedas. Espera un momento.");
  }

  const room = await findOpenRoom(env, rawCode);
  if (room === null) {
    return errorResponse(404, "ROOM_NOT_FOUND", "Esa sala no existe o ya está cerrada.");
  }

  const infoResponse = await roomStub(env, room.id).fetch("https://room.internal/info", {
    method: "GET",
    headers: { "x-player-id": player.id },
  });

  if (!infoResponse.ok) {
    return errorResponse(404, "ROOM_NOT_FOUND", "Esa sala no existe o ya está cerrada.");
  }

  const info = (await infoResponse.json()) as {
    status: string;
    playerCount: number;
    capacity: number;
    isMember: boolean;
  };

  // Durante la partida solo se permite reconectar a quien ya está dentro.
  const canJoin =
    info.status === "WAITING"
      ? info.isMember || info.playerCount < info.capacity
      : info.isMember && info.status !== "CLOSED";

  return jsonResponse({
    room: {
      code: room.code,
      status: info.status,
      playerCount: info.playerCount,
      capacity: info.capacity,
      canJoin,
      isMember: info.isMember,
    },
  });
}

/** Autoriza el upgrade y lo reenvía al Durable Object de la sala. */
export async function handleRoomSocket(
  request: Request,
  env: Env,
  rawCode: string,
): Promise<Response> {
  const player = await requirePlayer(request, env);
  if (player === null) return errorResponse(401, "UNAUTHORIZED", "No hay una sesión válida.");

  if (!consumeRateLimit(clientKey(request, "room-ws"), 60, WINDOW_MS)) {
    return errorResponse(429, "RATE_LIMITED", "Demasiadas conexiones. Espera un momento.");
  }

  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return errorResponse(426, "EXPECTED_WEBSOCKET", "Se esperaba una conexión WebSocket.");
  }

  const room = await findOpenRoom(env, rawCode);
  if (room === null) {
    return errorResponse(404, "ROOM_NOT_FOUND", "Esa sala no existe o ya está cerrada.");
  }

  const headers = new Headers(request.headers);
  headers.set("x-player-id", player.id);
  // Las cabeceras deben ser ASCII; el DO decodifica el nombre.
  headers.set("x-player-name", encodeURIComponent(player.displayName));
  headers.set("x-player-avatar", player.avatarId);

  return roomStub(env, room.id).fetch(
    new Request("https://room.internal/ws", { method: "GET", headers }),
  );
}

async function findOpenRoom(env: Env, rawCode: string): Promise<RoomRow | null> {
  const code = normalizeRoomCode(rawCode);
  if (code === null) return null;

  const row = await env.DB.prepare(
    "SELECT id, code, status FROM rooms WHERE code = ? AND status = 'open'",
  )
    .bind(code)
    .first<RoomRow>();

  return row ?? null;
}
