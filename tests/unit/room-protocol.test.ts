import { describe, expect, it } from "vitest";

import {
  parseRoomClientMessage,
  ROOM_MAX_MESSAGE_BYTES,
  ROOM_PROTOCOL_VERSION,
} from "../../shared/room-protocol";

function payload(value: unknown): string {
  return JSON.stringify(value);
}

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
});
