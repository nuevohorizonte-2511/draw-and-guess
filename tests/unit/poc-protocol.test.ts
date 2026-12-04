import { describe, expect, it } from "vitest";

import { POC_MAX_TEXT_LENGTH, parsePocClientMessage } from "../../shared/poc-protocol";

describe("parsePocClientMessage", () => {
  it("acepta un PING válido y recorta espacios", () => {
    const result = parsePocClientMessage(
      JSON.stringify({ type: "POC_PING", version: 1, text: "  hola  " }),
    );

    expect(result).toEqual({
      ok: true,
      message: { type: "POC_PING", version: 1, text: "hola" },
    });
  });

  it("rechaza JSON inválido", () => {
    const result = parsePocClientMessage("{");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("POC_BAD_JSON");
  });

  it("rechaza versiones no soportadas", () => {
    const result = parsePocClientMessage(
      JSON.stringify({ type: "POC_PING", version: 2, text: "hola" }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("POC_UNSUPPORTED_VERSION");
  });

  it("rechaza tipos de mensaje desconocidos", () => {
    const result = parsePocClientMessage(JSON.stringify({ type: "DRAW_STROKE", version: 1 }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("POC_UNKNOWN_MESSAGE");
  });

  it("rechaza texto vacío o demasiado largo", () => {
    const empty = parsePocClientMessage(
      JSON.stringify({ type: "POC_PING", version: 1, text: "   " }),
    );
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("POC_INVALID_TEXT");

    const long = parsePocClientMessage(
      JSON.stringify({
        type: "POC_PING",
        version: 1,
        text: "x".repeat(POC_MAX_TEXT_LENGTH + 1),
      }),
    );
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.code).toBe("POC_INVALID_TEXT");
  });

  it("rechaza mensajes que superan el límite de bytes", () => {
    const result = parsePocClientMessage(
      JSON.stringify({ type: "POC_PING", version: 1, text: "x".repeat(2000) }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("POC_MESSAGE_TOO_LARGE");
  });
});
