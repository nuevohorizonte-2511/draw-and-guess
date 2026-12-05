/**
 * Contrato TEMPORAL de la prueba de arquitectura de la Fase 0.
 *
 * No forma parte del protocolo de juego descrito en
 * `docs/DATA_AND_REALTIME_PROTOCOL.md` y se retirará en la Fase 1.
 */

export const POC_PROTOCOL_VERSION = 1;
export const POC_MAX_MESSAGE_BYTES = 1024;
export const POC_MAX_TEXT_LENGTH = 200;

export type PocErrorCode =
  | "POC_BAD_JSON"
  | "POC_UNSUPPORTED_VERSION"
  | "POC_UNKNOWN_MESSAGE"
  | "POC_MESSAGE_TOO_LARGE"
  | "POC_INVALID_TEXT";

export interface PocPingMessage {
  type: "POC_PING";
  version: typeof POC_PROTOCOL_VERSION;
  text: string;
}

export type PocClientMessage = PocPingMessage;

export type PocServerMessage =
  | {
      type: "POC_WELCOME";
      version: 1;
      connectionId: string;
      /** Identificador de la instancia del DO. Cambia si el objeto se evicta. */
      instanceId: string;
      roomId: string;
      clientCount: number;
      counter: number;
      serverTime: number;
    }
  | {
      type: "POC_ECHO";
      version: 1;
      fromConnectionId: string;
      instanceId: string;
      text: string;
      serverTime: number;
    }
  | { type: "POC_PRESENCE"; version: 1; clientCount: number }
  | { type: "POC_COUNTER"; version: 1; value: number; serverTime: number }
  | { type: "POC_TICK"; version: 1; serverTime: number; counter: number }
  | {
      type: "POC_ERROR";
      version: 1;
      code: PocErrorCode;
      message: string;
    };

export type PocParseResult =
  | { ok: true; message: PocClientMessage }
  | { ok: false; code: PocErrorCode; message: string };

const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Valida un mensaje entrante en el borde del sistema.
 * El servidor nunca confía en el contenido del cliente.
 */
export function parsePocClientMessage(raw: string): PocParseResult {
  if (encoder.encode(raw).byteLength > POC_MAX_MESSAGE_BYTES) {
    return {
      ok: false,
      code: "POC_MESSAGE_TOO_LARGE",
      message: `El mensaje supera ${POC_MAX_MESSAGE_BYTES} bytes.`,
    };
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, code: "POC_BAD_JSON", message: "El mensaje no es JSON válido." };
  }

  if (!isRecord(data)) {
    return { ok: false, code: "POC_BAD_JSON", message: "El mensaje debe ser un objeto JSON." };
  }

  if (data.version !== POC_PROTOCOL_VERSION) {
    return {
      ok: false,
      code: "POC_UNSUPPORTED_VERSION",
      message: "Versión de protocolo no soportada.",
    };
  }

  if (data.type !== "POC_PING") {
    return { ok: false, code: "POC_UNKNOWN_MESSAGE", message: "Tipo de mensaje no soportado." };
  }

  if (typeof data.text !== "string") {
    return { ok: false, code: "POC_INVALID_TEXT", message: "El campo text debe ser una cadena." };
  }

  const text = data.text.trim();
  if (text.length === 0 || text.length > POC_MAX_TEXT_LENGTH) {
    return {
      ok: false,
      code: "POC_INVALID_TEXT",
      message: `El texto debe tener entre 1 y ${POC_MAX_TEXT_LENGTH} caracteres.`,
    };
  }

  return { ok: true, message: { type: "POC_PING", version: POC_PROTOCOL_VERSION, text } };
}
