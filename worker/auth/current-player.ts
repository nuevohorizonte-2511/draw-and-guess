import { parseCookies, verifySessionToken, SESSION_COOKIE_NAME } from "./session";

export interface CurrentPlayer {
  id: string;
  displayName: string;
  avatarId: string;
}

interface PlayerRow {
  id: string;
  display_name: string;
  avatar_id: string;
  status: string;
}

/**
 * Resuelve la identidad desde la cookie firmada. Nunca se acepta un
 * `playerId` enviado por el cliente en el cuerpo o la URL.
 */
export async function resolvePlayerId(request: Request, env: Env): Promise<string | null> {
  const secret = env.SESSION_SIGNING_SECRET;
  if (typeof secret !== "string" || secret.length === 0) return null;

  const token = parseCookies(request.headers.get("cookie")).get(SESSION_COOKIE_NAME);
  if (token === undefined) return null;

  const payload = await verifySessionToken(token, secret);
  return payload?.playerId ?? null;
}

export async function loadPlayer(env: Env, playerId: string): Promise<CurrentPlayer | null> {
  const row = await env.DB.prepare(
    "SELECT id, display_name, avatar_id, status FROM players WHERE id = ?",
  )
    .bind(playerId)
    .first<PlayerRow>();

  if (row === null || row.status !== "active") return null;

  return { id: row.id, displayName: row.display_name, avatarId: row.avatar_id };
}

export async function requirePlayer(request: Request, env: Env): Promise<CurrentPlayer | null> {
  const playerId = await resolvePlayerId(request, env);
  if (playerId === null) return null;
  return loadPlayer(env, playerId);
}

export function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}
