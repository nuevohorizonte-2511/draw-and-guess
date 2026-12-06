/**
 * Protocolo de lobby (Fase 1).
 *
 * Compartido por Worker, Durable Object, React y pruebas. Todos los
 * mensajes llevan `type` y `version`; el servidor valida siempre.
 */

export const ROOM_PROTOCOL_VERSION = 1;
export const ROOM_CAPACITY = 12;
export const ROOM_MAX_MESSAGE_BYTES = 1024;
export const ROOM_MAX_ID_LENGTH = 64;

export const ROOM_CLOSE_CODES = {
  notFound: 4000,
  kicked: 4001,
  full: 4002,
  closed: 4003,
  unauthorized: 4401,
  internal: 4500,
} as const;

export type RoomStatus = "WAITING" | "CLOSED";

export interface RoomPlayerView {
  id: string;
  displayName: string;
  avatarId: string;
  isHost: boolean;
  connected: boolean;
}

export type RoomErrorCode =
  | "BAD_JSON"
  | "BAD_MESSAGE"
  | "UNSUPPORTED_VERSION"
  | "MESSAGE_TOO_LARGE"
  | "RATE_LIMITED"
  | "FORBIDDEN"
  | "UNAUTHORIZED"
  | "PLAYER_NOT_FOUND"
  | "ROOM_FULL"
  | "ROOM_CLOSED"
  | "ROOM_NOT_FOUND"
  | "NOT_FOUND";

export type RoomClientMessage =
  | { type: "PING"; version: 1 }
  | { type: "LEAVE_ROOM"; version: 1 }
  | { type: "HOST_KICK_PLAYER"; version: 1; requestId?: string; targetPlayerId: string };

export type RoomServerMessage =
  | {
      type: "ROOM_SNAPSHOT";
      version: 1;
      code: string;
      status: RoomStatus;
      capacity: number;
      you: { playerId: string; isHost: boolean };
      players: RoomPlayerView[];
      serverTime: number;
    }
  | { type: "PLAYER_JOINED"; version: 1; player: RoomPlayerView; players: RoomPlayerView[] }
  | {
      type: "PLAYER_LEFT";
      version: 1;
      playerId: string;
      reason: "left" | "disconnected" | "kicked";
      players: RoomPlayerView[];
    }
  | { type: "HOST_CHANGED"; version: 1; hostPlayerId: string; players: RoomPlayerView[] }
  | { type: "ROOM_CLOSED"; version: 1; reason: "expired" | "closed_by_host" }
  | { type: "PONG"; version: 1; serverTime: number }
  | {
      type: "ERROR";
      version: 1;
      code: RoomErrorCode;
      message: string;
      requestId?: string;
    };

export type RoomParseResult =
  | { ok: true; message: RoomClientMessage }
  | { ok: false; code: RoomErrorCode; message: string; requestId?: string };

const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalRequestId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= ROOM_MAX_ID_LENGTH
    ? value
    : undefined;
}

/** Valida en el borde: tamaño, esquema, versión y tipo. */
export function parseRoomClientMessage(raw: string): RoomParseResult {
  if (encoder.encode(raw).byteLength > ROOM_MAX_MESSAGE_BYTES) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LARGE",
      message: `El mensaje supera ${ROOM_MAX_MESSAGE_BYTES} bytes.`,
    };
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, code: "BAD_JSON", message: "El mensaje no es JSON válido." };
  }

  if (!isRecord(data)) {
    return { ok: false, code: "BAD_JSON", message: "El mensaje debe ser un objeto JSON." };
  }

  const requestId = optionalRequestId(data.requestId);

  if (data.version !== ROOM_PROTOCOL_VERSION) {
    return {
      ok: false,
      code: "UNSUPPORTED_VERSION",
      message: "Versión de protocolo no soportada.",
      requestId,
    };
  }

  if (data.type === "PING") {
    return { ok: true, message: { type: "PING", version: ROOM_PROTOCOL_VERSION } };
  }

  if (data.type === "LEAVE_ROOM") {
    return { ok: true, message: { type: "LEAVE_ROOM", version: ROOM_PROTOCOL_VERSION } };
  }

  if (data.type === "HOST_KICK_PLAYER") {
    const targetPlayerId = data.targetPlayerId;
    if (
      typeof targetPlayerId !== "string" ||
      targetPlayerId.length === 0 ||
      targetPlayerId.length > ROOM_MAX_ID_LENGTH
    ) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "El jugador indicado no es válido.",
        requestId,
      };
    }
    return {
      ok: true,
      message: {
        type: "HOST_KICK_PLAYER",
        version: ROOM_PROTOCOL_VERSION,
        targetPlayerId,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  return { ok: false, code: "BAD_MESSAGE", message: "Tipo de mensaje no soportado.", requestId };
}
