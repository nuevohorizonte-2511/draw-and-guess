import { AVATARS, isAvatarId } from "../../shared/avatars";
import { validateDisplayName } from "../../shared/profile";
import { isSecureRequest, requirePlayer, resolvePlayerId } from "../auth/current-player";
import { createSessionToken, serializeSessionCookie } from "../auth/session";
import { errorResponse, isRecord, jsonResponse, readJsonBody } from "../http";
import { clientKey, consumeRateLimit } from "./rate-limit";

interface PlayerRow {
  id: string;
  display_name: string;
  avatar_id: string;
}

const SESSION_WRITE_LIMIT = 10;
const SESSION_WRITE_WINDOW_MS = 60_000;

export async function handleSession(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    const player = await requirePlayer(request, env);
    if (player === null) {
      return errorResponse(401, "UNAUTHORIZED", "No hay una sesión válida.");
    }
    return jsonResponse({ player });
  }

  if (request.method !== "POST") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Método no permitido.");
  }

  return handleCreateSession(request, env);
}

export function handleAvatars(): Response {
  return jsonResponse({ avatars: AVATARS });
}

async function handleCreateSession(request: Request, env: Env): Promise<Response> {
  if (!consumeRateLimit(clientKey(request, "session"), SESSION_WRITE_LIMIT, SESSION_WRITE_WINDOW_MS)) {
    return errorResponse(429, "RATE_LIMITED", "Demasiados intentos. Espera un momento.");
  }

  const secret = env.SESSION_SIGNING_SECRET;
  if (typeof secret !== "string" || secret.length === 0) {
    return errorResponse(503, "SERVER_MISCONFIGURED", "La sesión no está configurada.");
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return errorResponse(body.status, body.code, body.message);
  }
  if (!isRecord(body.value)) {
    return errorResponse(400, "BAD_JSON", "El cuerpo debe ser un objeto JSON.");
  }

  const name = validateDisplayName(body.value.displayName);
  if (!name.ok) {
    return errorResponse(400, name.code, name.message);
  }

  if (!isAvatarId(body.value.avatarId)) {
    return errorResponse(400, "INVALID_AVATAR", "Ese avatar no existe en el catálogo.");
  }

  const avatarId = body.value.avatarId;
  const now = Date.now();

  const existingId = await resolvePlayerId(request, env);
  const existing = existingId === null ? null : await findOwnPlayer(env, existingId);
  if (existing !== null) {
    return issueSession(request, env, existing.id, secret, now, name.value, avatarId);
  }

  const playerId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO players (id, display_name, avatar_id, created_at, updated_at, status)
     VALUES (?, ?, ?, ?, ?, 'active')`,
  )
    .bind(playerId, name.value, avatarId, now, now)
    .run();

  return issueSession(request, env, playerId, secret, now, name.value, avatarId);
}

/** Reutiliza el perfil solo si la fila existe y sigue activa. */
async function findOwnPlayer(env: Env, playerId: string): Promise<PlayerRow | null> {
  const row = await env.DB.prepare(
    "SELECT id, display_name, avatar_id FROM players WHERE id = ? AND status = 'active'",
  )
    .bind(playerId)
    .first<PlayerRow>();

  return row ?? null;
}

async function issueSession(
  request: Request,
  env: Env,
  playerId: string,
  secret: string,
  now: number,
  displayName: string,
  avatarId: string,
): Promise<Response> {
  await env.DB.prepare("UPDATE players SET display_name = ?, avatar_id = ?, updated_at = ? WHERE id = ?")
    .bind(displayName, avatarId, now, playerId)
    .run();

  const token = await createSessionToken(playerId, secret, now);
  const secure = isSecureRequest(request);

  return jsonResponse(
    { player: { id: playerId, displayName, avatarId } },
    { headers: { "Set-Cookie": serializeSessionCookie(token, secure) } },
  );
}
