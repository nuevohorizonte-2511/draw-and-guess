/**
 * Código público de invitación.
 *
 * 32 símbolos sin caracteres confusos (sin O/0 ni I/1). Seis símbolos
 * aportan 30 bits de entropía y no son una credencial de autorización.
 */

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_COLLISION_RETRIES = 5;

const CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export function generateRoomCode(): string {
  // 256 es múltiplo de 32: el módulo no introduce sesgo.
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);

  let code = "";
  for (const byte of bytes) {
    code += ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

/** Acepta minúsculas y espacios, pero solo devuelve códigos válidos. */
export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim().toUpperCase();
  return CODE_PATTERN.test(candidate) ? candidate : null;
}

export function isValidRoomCode(value: unknown): value is string {
  return typeof value === "string" && CODE_PATTERN.test(value);
}
