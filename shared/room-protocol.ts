/**
 * Protocolo de sala (Fases 1 y 2).
 *
 * Compartido por Worker, Durable Object, React y pruebas. Todos los
 * mensajes llevan `type` y `version`; el servidor valida siempre.
 */

import {
  CANVAS_MAX_POINTS_PER_BATCH,
  isValidDrawColor,
  isValidDrawPoint,
  isValidDrawWidth,
  isValidStrokeId,
  type CanvasStroke,
  type DrawPoint,
  type DrawStrokeInput,
  type DrawTool,
} from "./canvas";
import {
  CHAT_MAX_LENGTH,
  CUSTOM_WORDS_MAX_PER_MESSAGE,
  parseCustomWord,
  parseGameSettings,
  type GamePhase,
  type GameSettings,
  type GameView,
  type TeamId,
} from "./game";

export const ROOM_PROTOCOL_VERSION = 1;
export const ROOM_CAPACITY = 12;
/** Límite absoluto; los mensajes de dibujo pueden ocupar hasta 8 KiB. */
export const ROOM_MAX_MESSAGE_BYTES = 8 * 1024;
/** Los mensajes que no son de dibujo mantienen el límite de la Fase 1. */
export const ROOM_MAX_LOBBY_MESSAGE_BYTES = 1024;
export const ROOM_MAX_ID_LENGTH = 64;

export const ROOM_CLOSE_CODES = {
  notFound: 4000,
  kicked: 4001,
  full: 4002,
  closed: 4003,
  /** La partida ya empezó y el jugador no estaba dentro. */
  inProgress: 4004,
  unauthorized: 4401,
  internal: 4500,
} as const;

/** El estado de la sala coincide con la fase de partida activa. */
export type RoomStatus = "WAITING" | GamePhase | "CLOSED";

export interface RoomPlayerView {
  id: string;
  displayName: string;
  avatarId: string;
  isHost: boolean;
  connected: boolean;
  teamId: TeamId | null;
}

export interface RoomCustomWordView {
  id: number;
  word: string;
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
  | "NOT_FOUND"
  | "BAD_STATE"
  | "NOT_ENOUGH_PLAYERS"
  | "ROOM_IN_PROGRESS"
  | "TEAMS_REQUIRED"
  | "WORD_POOL_TOO_SMALL"
  | "DUPLICATE_WORD"
  | "WORD_LIMIT_REACHED";

export type RoomClientMessage =
  | { type: "PING"; version: 1 }
  | { type: "LEAVE_ROOM"; version: 1 }
  | { type: "HOST_KICK_PLAYER"; version: 1; requestId?: string; targetPlayerId: string }
  | { type: "HOST_START_MATCH"; version: 1; requestId?: string; settings: GameSettings }
  | { type: "HOST_SET_TEAM"; version: 1; requestId?: string; targetPlayerId: string; teamId: TeamId | null }
  | { type: "HOST_AUTO_ASSIGN_TEAMS"; version: 1; requestId?: string }
  | { type: "CUSTOM_WORDS_ADD"; version: 1; requestId?: string; words: string[] }
  | { type: "CUSTOM_WORDS_REMOVE"; version: 1; requestId?: string; wordId: number }
  | { type: "WORD_SELECT"; version: 1; requestId?: string; wordOptionId: string }
  | { type: "CHAT_MESSAGE"; version: 1; text: string }
  | { type: "DRAW_CLEAR"; version: 1; requestId?: string }
  | { type: "DRAW_STROKE"; version: 1; stroke: DrawStrokeInput }
  | { type: "CANVAS_REQUEST"; version: 1 };

export type ChatEventKind = "chat" | "guess" | "correct" | "system";

export interface ChatEventView {
  id: string;
  playerId: string | null;
  displayName: string | null;
  text: string;
  kind: ChatEventKind;
  at: number;
}

export type RoomServerMessage =
  | {
      type: "ROOM_SNAPSHOT";
      version: 1;
      code: string;
      status: RoomStatus;
      capacity: number;
      you: { playerId: string; isHost: boolean; canDraw: boolean };
      drawerId: string | null;
      game: GameView | null;
      players: RoomPlayerView[];
      /** Solo el anfitrión recibe las palabras de la sala mientras puede editarlas. */
      customWords: RoomCustomWordView[];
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
  | { type: "DRAW_EVENT"; version: 1; stroke: CanvasStroke }
  | { type: "CHAT_EVENT"; version: 1; message: ChatEventView }
  | { type: "CANVAS_CLEARED"; version: 1; sequence: number }
  | {
      type: "CANVAS_SNAPSHOT";
      version: 1;
      drawerId: string | null;
      sequence: number;
      strokes: CanvasStroke[];
    }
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
const WORD_OPTION_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalRequestId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= ROOM_MAX_ID_LENGTH
    ? value
    : undefined;
}

function parseDrawStroke(value: unknown): DrawStrokeInput | null {
  if (!isRecord(value)) return null;

  const { strokeId, tool, color, width, points } = value;
  if (!isValidStrokeId(strokeId)) return null;
  if (tool !== "pen" && tool !== "eraser") return null;
  if (!isValidDrawColor(color)) return null;
  if (!isValidDrawWidth(width)) return null;
  if (
    !Array.isArray(points) ||
    points.length === 0 ||
    points.length > CANVAS_MAX_POINTS_PER_BATCH ||
    !points.every(isValidDrawPoint)
  ) {
    return null;
  }

  return {
    strokeId,
    tool: tool as DrawTool,
    color,
    width,
    points: (points as DrawPoint[]).map((point) => ({ x: point.x, y: point.y })),
  };
}

/** Valida en el borde: tamaño, esquema, versión y tipo. */
export function parseRoomClientMessage(raw: string): RoomParseResult {
  const byteLength = encoder.encode(raw).byteLength;
  if (byteLength > ROOM_MAX_MESSAGE_BYTES) {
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

  // Solo los mensajes de dibujo y la importación de palabras pueden
  // superar el límite del lobby; ambos tienen un tope absoluto de 8 KiB.
  if (
    data.type !== "DRAW_STROKE" &&
    data.type !== "CUSTOM_WORDS_ADD" &&
    byteLength > ROOM_MAX_LOBBY_MESSAGE_BYTES
  ) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LARGE",
      message: `El mensaje supera ${ROOM_MAX_LOBBY_MESSAGE_BYTES} bytes.`,
      requestId,
    };
  }

  if (data.type === "PING") {
    return { ok: true, message: { type: "PING", version: ROOM_PROTOCOL_VERSION } };
  }

  if (data.type === "LEAVE_ROOM") {
    return { ok: true, message: { type: "LEAVE_ROOM", version: ROOM_PROTOCOL_VERSION } };
  }

  if (data.type === "CANVAS_REQUEST") {
    return { ok: true, message: { type: "CANVAS_REQUEST", version: ROOM_PROTOCOL_VERSION } };
  }

  if (data.type === "DRAW_CLEAR") {
    return {
      ok: true,
      message: {
        type: "DRAW_CLEAR",
        version: ROOM_PROTOCOL_VERSION,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "DRAW_STROKE") {
    const stroke = parseDrawStroke(data.stroke);
    if (stroke === null) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "El trazo no es válido.",
        requestId,
      };
    }
    return {
      ok: true,
      message: { type: "DRAW_STROKE", version: ROOM_PROTOCOL_VERSION, stroke },
    };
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

  if (data.type === "HOST_SET_TEAM") {
    const targetPlayerId = data.targetPlayerId;
    const teamId = data.teamId;
    if (
      typeof targetPlayerId !== "string" ||
      targetPlayerId.length === 0 ||
      targetPlayerId.length > ROOM_MAX_ID_LENGTH ||
      !(teamId === null || teamId === "A" || teamId === "B")
    ) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "La asignación de equipo no es válida.",
        requestId,
      };
    }
    return {
      ok: true,
      message: {
        type: "HOST_SET_TEAM",
        version: ROOM_PROTOCOL_VERSION,
        targetPlayerId,
        teamId,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "HOST_AUTO_ASSIGN_TEAMS") {
    return {
      ok: true,
      message: {
        type: "HOST_AUTO_ASSIGN_TEAMS",
        version: ROOM_PROTOCOL_VERSION,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "CUSTOM_WORDS_ADD") {
    if (
      !Array.isArray(data.words) ||
      data.words.length === 0 ||
      data.words.length > CUSTOM_WORDS_MAX_PER_MESSAGE
    ) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: `Envía entre 1 y ${CUSTOM_WORDS_MAX_PER_MESSAGE} palabras.`,
        requestId,
      };
    }

    const words: string[] = [];
    for (const item of data.words) {
      const word = parseCustomWord(item);
      if (word === null) {
        return {
          ok: false,
          code: "BAD_MESSAGE",
          message: "Cada palabra debe tener entre 2 y 40 letras y no contener HTML.",
          requestId,
        };
      }
      words.push(word);
    }

    return {
      ok: true,
      message: {
        type: "CUSTOM_WORDS_ADD",
        version: ROOM_PROTOCOL_VERSION,
        words,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "CUSTOM_WORDS_REMOVE") {
    const wordId = data.wordId;
    if (typeof wordId !== "number" || !Number.isSafeInteger(wordId) || wordId <= 0) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "La palabra indicada no es válida.",
        requestId,
      };
    }
    return {
      ok: true,
      message: {
        type: "CUSTOM_WORDS_REMOVE",
        version: ROOM_PROTOCOL_VERSION,
        wordId,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "HOST_START_MATCH") {
    const settings = parseGameSettings(data.settings);
    if (settings === null) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "La configuración de la partida no es válida.",
        requestId,
      };
    }
    return {
      ok: true,
      message: {
        type: "HOST_START_MATCH",
        version: ROOM_PROTOCOL_VERSION,
        settings,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "WORD_SELECT") {
    const wordOptionId = data.wordOptionId;
    if (typeof wordOptionId !== "string" || !WORD_OPTION_ID.test(wordOptionId)) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "La opción de palabra no es válida.",
        requestId,
      };
    }
    return {
      ok: true,
      message: {
        type: "WORD_SELECT",
        version: ROOM_PROTOCOL_VERSION,
        wordOptionId,
        ...(requestId === undefined ? {} : { requestId }),
      },
    };
  }

  if (data.type === "CHAT_MESSAGE") {
    if (typeof data.text !== "string") {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: "El mensaje de chat no es válido.",
        requestId,
      };
    }
    const text = data.text.trim();
    if (text.length === 0 || text.length > CHAT_MAX_LENGTH) {
      return {
        ok: false,
        code: "BAD_MESSAGE",
        message: `El mensaje debe tener entre 1 y ${CHAT_MAX_LENGTH} caracteres.`,
        requestId,
      };
    }
    return {
      ok: true,
      message: { type: "CHAT_MESSAGE", version: ROOM_PROTOCOL_VERSION, text },
    };
  }

  return { ok: false, code: "BAD_MESSAGE", message: "Tipo de mensaje no soportado.", requestId };
}
