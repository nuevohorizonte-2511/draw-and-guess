import { describe, expect, it } from "vitest";

import {
  parseRoomClientMessage,
  ROOM_MAX_LOBBY_MESSAGE_BYTES,
  ROOM_MAX_MESSAGE_BYTES,
  ROOM_PROTOCOL_VERSION,
} from "../../shared/room-protocol";

function payload(value: unknown): string {
  return JSON.stringify(value);
}

const validStroke = {
  strokeId: "stroke_1",
  tool: "pen" as const,
  color: "#1b2433",
  width: 4,
  points: [
    { x: 1.25, y: 2 },
    { x: 3, y: 4 },
  ],
};

describe("parseRoomClientMessage", () => {
  it("acepta PING y descarta campos extra", () => {
    const result = parseRoomClientMessage(
      payload({ type: "PING", version: ROOM_PROTOCOL_VERSION, extra: true }),
    );
    expect(result).toEqual({ ok: true, message: { type: "PING", version: 1 } });
  });

  it("acepta LEAVE_ROOM", () => {
    expect(parseRoomClientMessage(payload({ type: "LEAVE_ROOM", version: 1 }))).toEqual({
      ok: true,
      message: { type: "LEAVE_ROOM", version: 1 },
    });
  });

  it("acepta HOST_KICK_PLAYER con requestId", () => {
    const result = parseRoomClientMessage(
      payload({
        type: "HOST_KICK_PLAYER",
        version: 1,
        targetPlayerId: "player-1",
        requestId: "req-1",
      }),
    );
    expect(result).toEqual({
      ok: true,
      message: {
        type: "HOST_KICK_PLAYER",
        version: 1,
        targetPlayerId: "player-1",
        requestId: "req-1",
      },
    });
  });

  it("exige targetPlayerId en HOST_KICK_PLAYER", () => {
    const result = parseRoomClientMessage(
      payload({ type: "HOST_KICK_PLAYER", version: 1 }),
    );
    expect(result).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
  });

  it("rechaza un targetPlayerId vacío o demasiado largo", () => {
    expect(
      parseRoomClientMessage(payload({ type: "HOST_KICK_PLAYER", version: 1, targetPlayerId: "" })),
    ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });

    expect(
      parseRoomClientMessage(
        payload({ type: "HOST_KICK_PLAYER", version: 1, targetPlayerId: "x".repeat(65) }),
      ),
    ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
  });

  it("ignora requestId inválidos sin fallar", () => {
    const result = parseRoomClientMessage(
      payload({
        type: "HOST_KICK_PLAYER",
        version: 1,
        targetPlayerId: "player-1",
        requestId: "x".repeat(65),
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect("requestId" in result.message).toBe(false);
  });

  it("rechaza versiones no soportadas y conserva requestId", () => {
    const result = parseRoomClientMessage(
      payload({ type: "PING", version: 2, requestId: "req-9" }),
    );
    expect(result).toEqual({
      ok: false,
      code: "UNSUPPORTED_VERSION",
      message: expect.any(String),
      requestId: "req-9",
    });
  });

  it("rechaza tipos de mensaje desconocidos", () => {
    expect(parseRoomClientMessage(payload({ type: "SHUTDOWN", version: 1 }))).toMatchObject({
      ok: false,
      code: "BAD_MESSAGE",
    });
  });

  it("rechaza JSON inválido y valores no objeto", () => {
    expect(parseRoomClientMessage("{")).toMatchObject({ ok: false, code: "BAD_JSON" });
    expect(parseRoomClientMessage("[]")).toMatchObject({ ok: false, code: "BAD_JSON" });
    expect(parseRoomClientMessage("null")).toMatchObject({ ok: false, code: "BAD_JSON" });
  });

  it("rechaza mensajes que superan el tamaño máximo", () => {
    const oversized = payload({
      type: "PING",
      version: 1,
      padding: "a".repeat(ROOM_MAX_MESSAGE_BYTES),
    });
    expect(parseRoomClientMessage(oversized)).toMatchObject({
      ok: false,
      code: "MESSAGE_TOO_LARGE",
    });
  });

  it("mantiene el límite de 1 KiB para los mensajes del lobby", () => {
    const big = payload({
      type: "PING",
      version: 1,
      padding: "a".repeat(ROOM_MAX_LOBBY_MESSAGE_BYTES),
    });
    expect(parseRoomClientMessage(big)).toMatchObject({
      ok: false,
      code: "MESSAGE_TOO_LARGE",
    });
  });
});

describe("parseRoomClientMessage: dibujo", () => {
  it("acepta DRAW_STROKE y descarta campos extra", () => {
    const result = parseRoomClientMessage(
      payload({ type: "DRAW_STROKE", version: 1, stroke: validStroke, extra: true }),
    );
    expect(result).toEqual({
      ok: true,
      message: { type: "DRAW_STROKE", version: 1, stroke: validStroke },
    });
  });

  it("permite lotes de trazo de más de 1 KiB", () => {
    const points = Array.from({ length: 120 }, (_, index) => ({
      x: index * 5,
      y: index,
    }));
    const raw = payload({
      type: "DRAW_STROKE",
      version: 1,
      stroke: { ...validStroke, points },
    });
    expect(raw.length).toBeGreaterThan(ROOM_MAX_LOBBY_MESSAGE_BYTES);
    expect(raw.length).toBeLessThan(ROOM_MAX_MESSAGE_BYTES);
    expect(parseRoomClientMessage(raw)).toMatchObject({ ok: true });
  });

  it("rechaza trazos con herramienta, color o grosor inválidos", () => {
    const invalidValues = [
      { tool: "brush" },
      { color: "red" },
      { width: 0 },
      { width: 33 },
      { width: 3.5 },
      { strokeId: "" },
      { strokeId: "a".repeat(65) },
    ];

    for (const change of invalidValues) {
      const result = parseRoomClientMessage(
        payload({
          type: "DRAW_STROKE",
          version: 1,
          stroke: { ...validStroke, ...change },
        }),
      );
      expect(result, JSON.stringify(change)).toMatchObject({
        ok: false,
        code: "BAD_MESSAGE",
      });
    }
  });

  it("rechaza lotes vacíos, demasiado grandes o con puntos fuera de límites", () => {
    const invalidPoints = [
      [],
      Array.from({ length: 257 }, () => ({ x: 1, y: 1 })),
      [{ x: -1, y: 0 }],
      [{ x: 1001, y: 0 }],
      [{ x: 0, y: 601 }],
      [{ x: "1", y: 2 }],
    ];

    for (const points of invalidPoints) {
      const result = parseRoomClientMessage(
        payload({
          type: "DRAW_STROKE",
          version: 1,
          stroke: { ...validStroke, points },
        }),
      );
      expect(result).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    }
  });

  it("acepta HOST_START_MATCH con y sin ajustes", () => {
    expect(
      parseRoomClientMessage(
        payload({
          type: "HOST_START_MATCH",
          version: 1,
          settings: { rounds: 5, turnSeconds: 60 },
          requestId: "start-1",
        }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "HOST_START_MATCH",
        version: 1,
        settings: {
          rounds: 5,
          turnSeconds: 60,
          mode: "individual",
          categories: [],
          difficulty: "any",
          customWordMode: "off",
        },
        requestId: "start-1",
      },
    });

    expect(
      parseRoomClientMessage(payload({ type: "HOST_START_MATCH", version: 1 })),
    ).toEqual({
      ok: true,
      message: {
        type: "HOST_START_MATCH",
        version: 1,
        settings: {
          rounds: 3,
          turnSeconds: 80,
          mode: "individual",
          categories: [],
          difficulty: "any",
          customWordMode: "off",
        },
      },
    });
  });

  it("rechaza ajustes de partida no permitidos", () => {
    expect(
      parseRoomClientMessage(
        payload({
          type: "HOST_START_MATCH",
          version: 1,
          settings: { rounds: 2, turnSeconds: 80 },
        }),
      ),
    ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
  });

  it("acepta WORD_SELECT y rechaza identificadores inválidos", () => {
    expect(
      parseRoomClientMessage(
        payload({ type: "WORD_SELECT", version: 1, wordOptionId: "opt_2", requestId: "w-1" }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "WORD_SELECT",
        version: 1,
        wordOptionId: "opt_2",
        requestId: "w-1",
      },
    });

    for (const wordOptionId of ["", "a b", "x".repeat(65), 2]) {
      expect(
        parseRoomClientMessage(payload({ type: "WORD_SELECT", version: 1, wordOptionId })),
      ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    }
  });

  it("acepta CHAT_MESSAGE recortado y rechaza vacíos o demasiado largos", () => {
    expect(
      parseRoomClientMessage(payload({ type: "CHAT_MESSAGE", version: 1, text: "  jirafa  " })),
    ).toEqual({
      ok: true,
      message: { type: "CHAT_MESSAGE", version: 1, text: "jirafa" },
    });

    for (const text of ["   ", "x".repeat(201), 5]) {
      expect(
        parseRoomClientMessage(payload({ type: "CHAT_MESSAGE", version: 1, text })),
      ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    }
  });

  it("acepta DRAW_CLEAR con requestId y CANVAS_REQUEST", () => {
    expect(
      parseRoomClientMessage(
        payload({ type: "DRAW_CLEAR", version: 1, requestId: "clear-1" }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "DRAW_CLEAR", version: 1, requestId: "clear-1" },
    });

    expect(parseRoomClientMessage(payload({ type: "CANVAS_REQUEST", version: 1 }))).toEqual({
      ok: true,
      message: { type: "CANVAS_REQUEST", version: 1 },
    });
  });
});

describe("parseRoomClientMessage: equipos y palabras de sala", () => {
  it("acepta HOST_SET_TEAM con equipo o sin equipo", () => {
    expect(
      parseRoomClientMessage(
        payload({
          type: "HOST_SET_TEAM",
          version: 1,
          targetPlayerId: "player-1",
          teamId: "A",
          requestId: "team-1",
        }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "HOST_SET_TEAM",
        version: 1,
        targetPlayerId: "player-1",
        teamId: "A",
        requestId: "team-1",
      },
    });

    expect(
      parseRoomClientMessage(
        payload({ type: "HOST_SET_TEAM", version: 1, targetPlayerId: "player-1", teamId: null }),
      ),
    ).toMatchObject({ ok: true, message: { teamId: null } });
  });

  it("rechaza equipos o jugadores inválidos", () => {
    for (const teamId of ["C", "a", "", 1, undefined]) {
      expect(
        parseRoomClientMessage(
          payload({ type: "HOST_SET_TEAM", version: 1, targetPlayerId: "player-1", teamId }),
        ),
        String(teamId),
      ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    }

    expect(
      parseRoomClientMessage(
        payload({ type: "HOST_SET_TEAM", version: 1, targetPlayerId: "", teamId: "A" }),
      ),
    ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
  });

  it("acepta HOST_AUTO_ASSIGN_TEAMS", () => {
    expect(
      parseRoomClientMessage(
        payload({ type: "HOST_AUTO_ASSIGN_TEAMS", version: 1, requestId: "auto-1" }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "HOST_AUTO_ASSIGN_TEAMS", version: 1, requestId: "auto-1" },
    });
  });

  it("normaliza y valida la importación de palabras", () => {
    expect(
      parseRoomClientMessage(
        payload({
          type: "CUSTOM_WORDS_ADD",
          version: 1,
          words: ["  Dragón   Azul ", "arco-iris"],
          requestId: "words-1",
        }),
      ),
    ).toEqual({
      ok: true,
      message: {
        type: "CUSTOM_WORDS_ADD",
        version: 1,
        words: ["Dragón Azul", "arco-iris"],
        requestId: "words-1",
      },
    });

    for (const words of [[], ["<b>hola</b>"], ["a"], ["pizza", 5], "pizza"]) {
      expect(
        parseRoomClientMessage(payload({ type: "CUSTOM_WORDS_ADD", version: 1, words })),
        JSON.stringify(words),
      ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    }
  });

  it("permite importaciones de más de 1 KiB hasta el tope absoluto", () => {
    const words = Array.from(
      { length: 50 },
      (_, index) => `palabra${"x".repeat(20)}${String.fromCharCode(97 + (index % 26))}`,
    );
    const raw = payload({ type: "CUSTOM_WORDS_ADD", version: 1, words });
    expect(raw.length).toBeGreaterThan(ROOM_MAX_LOBBY_MESSAGE_BYTES);
    expect(raw.length).toBeLessThan(ROOM_MAX_MESSAGE_BYTES);
    expect(parseRoomClientMessage(raw)).toMatchObject({ ok: true });
  });

  it("acepta CUSTOM_WORDS_REMOVE solo con identificadores enteros positivos", () => {
    expect(
      parseRoomClientMessage(
        payload({ type: "CUSTOM_WORDS_REMOVE", version: 1, wordId: 7, requestId: "remove-1" }),
      ),
    ).toEqual({
      ok: true,
      message: { type: "CUSTOM_WORDS_REMOVE", version: 1, wordId: 7, requestId: "remove-1" },
    });

    for (const wordId of [0, -1, 1.5, "7", null]) {
      expect(
        parseRoomClientMessage(payload({ type: "CUSTOM_WORDS_REMOVE", version: 1, wordId })),
        String(wordId),
      ).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    }
  });

  it("acepta la configuración completa de la Fase 4", () => {
    expect(
      parseRoomClientMessage(
        payload({
          type: "HOST_START_MATCH",
          version: 1,
          settings: {
            rounds: 3,
            turnSeconds: 80,
            mode: "teams",
            categories: ["Animales"],
            difficulty: "easy",
            customWordMode: "mixed",
          },
        }),
      ),
    ).toMatchObject({ ok: true, message: { settings: { mode: "teams" } } });
  });
});
