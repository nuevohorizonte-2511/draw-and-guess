/** Reglas de validación del nombre visible. */

export const DISPLAY_NAME_MIN_LENGTH = 2;
export const DISPLAY_NAME_MAX_LENGTH = 20;

export type DisplayNameValidation =
  | { ok: true; value: string }
  | { ok: false; code: "INVALID_DISPLAY_NAME"; message: string };

const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;
const WHITESPACE = /\s+/g;

/**
 * Normaliza sin alterar el significado: unicode NFC, sin espacios
 * repetidos ni extremos. El nombre visible nunca se usa como identidad.
 */
export function normalizeDisplayName(raw: string): string {
  return raw.normalize("NFC").replace(WHITESPACE, " ").trim();
}

export function validateDisplayName(raw: unknown): DisplayNameValidation {
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: "INVALID_DISPLAY_NAME",
      message: "El nombre debe ser texto.",
    };
  }

  if (CONTROL_CHARACTERS.test(raw)) {
    return {
      ok: false,
      code: "INVALID_DISPLAY_NAME",
      message: "El nombre contiene caracteres no permitidos.",
    };
  }

  const value = normalizeDisplayName(raw);
  const length = [...value].length;

  if (length < DISPLAY_NAME_MIN_LENGTH) {
    return {
      ok: false,
      code: "INVALID_DISPLAY_NAME",
      message: `El nombre debe tener al menos ${DISPLAY_NAME_MIN_LENGTH} caracteres.`,
    };
  }

  if (length > DISPLAY_NAME_MAX_LENGTH) {
    return {
      ok: false,
      code: "INVALID_DISPLAY_NAME",
      message: `El nombre no puede superar ${DISPLAY_NAME_MAX_LENGTH} caracteres.`,
    };
  }

  return { ok: true, value };
}
