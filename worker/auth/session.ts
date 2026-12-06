/**
 * Sesión de invitado.
 *
 * El Worker emite un `playerId` opaco y lo firma con HMAC-SHA256 (Web
 * Crypto). La credencial viaja en una cookie `HttpOnly` de mismo origen,
 * que el navegador envía también en el upgrade del WebSocket.
 */

export const SESSION_COOKIE_NAME = "dng_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_VERSION = "v1";

export interface SessionPayload {
  v: 1;
  playerId: string;
  issuedAt: number;
  expiresAt: number;
}

const encoder = new TextEncoder();
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const BASE64URL_LOOKUP: ReadonlyMap<string, number> = new Map(
  [...BASE64URL_ALPHABET].map((char, index) => [char, index]),
);

/** Base64url sin relleno. Implementado para no depender de `btoa`. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let output = "";
  let index = 0;

  for (; index + 2 < bytes.length; index += 3) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!;
    output += BASE64URL_ALPHABET[(chunk >> 18) & 63];
    output += BASE64URL_ALPHABET[(chunk >> 12) & 63];
    output += BASE64URL_ALPHABET[(chunk >> 6) & 63];
    output += BASE64URL_ALPHABET[chunk & 63];
  }

  const remaining = bytes.length - index;
  if (remaining === 1) {
    const chunk = bytes[index]! << 16;
    output += BASE64URL_ALPHABET[(chunk >> 18) & 63];
    output += BASE64URL_ALPHABET[(chunk >> 12) & 63];
  } else if (remaining === 2) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8);
    output += BASE64URL_ALPHABET[(chunk >> 18) & 63];
    output += BASE64URL_ALPHABET[(chunk >> 12) & 63];
    output += BASE64URL_ALPHABET[(chunk >> 6) & 63];
  }

  return output;
}

export function decodeBase64Url(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;

  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (const char of text) {
    const value = BASE64URL_LOOKUP.get(char);
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }

  return Uint8Array.from(bytes);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return new Uint8Array(signature);
}

export async function createSessionToken(
  playerId: string,
  secret: string,
  now: number = Date.now(),
): Promise<string> {
  const payload: SessionPayload = {
    v: 1,
    playerId,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  const encodedPayload = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = encodeBase64Url(await hmacSha256(secret, `${TOKEN_VERSION}.${encodedPayload}`));
  return `${TOKEN_VERSION}.${encodedPayload}.${signature}`;
}

function parsePayload(encodedPayload: string): SessionPayload | null {
  const bytes = decodeBase64Url(encodedPayload);
  if (bytes === null) return null;

  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }

  if (typeof data !== "object" || data === null) return null;
  const payload = data as Record<string, unknown>;

  if (
    payload.v !== 1 ||
    typeof payload.playerId !== "string" ||
    payload.playerId.length === 0 ||
    payload.playerId.length > 64 ||
    typeof payload.issuedAt !== "number" ||
    typeof payload.expiresAt !== "number"
  ) {
    return null;
  }

  return {
    v: 1,
    playerId: payload.playerId,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
  };
}

export async function verifySessionToken(
  token: string,
  secret: string,
  now: number = Date.now(),
): Promise<SessionPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [version, encodedPayload, signature] = parts;
  if (version !== TOKEN_VERSION || encodedPayload.length === 0 || signature.length === 0) {
    return null;
  }

  const expected = encodeBase64Url(await hmacSha256(secret, `${TOKEN_VERSION}.${encodedPayload}`));
  if (!constantTimeEqual(signature, expected)) return null;

  const payload = parsePayload(encodedPayload);
  if (payload === null) return null;
  if (payload.expiresAt <= now || payload.issuedAt > now + 60_000) return null;

  return payload;
}

export function parseCookies(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (header === null) return cookies;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    if (name.length === 0) continue;
    cookies.set(name, part.slice(separator + 1).trim());
  }

  return cookies;
}

export function serializeSessionCookie(token: string, secure: boolean): string {
  const attributes = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  const attributes = [`${SESSION_COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}
