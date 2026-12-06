import { describe, expect, it } from "vitest";

import {
  normalizeDisplayName,
  validateDisplayName,
} from "../../shared/profile";

describe("normalizeDisplayName", () => {
  it("recorta y colapsa espacios", () => {
    expect(normalizeDisplayName("  Ana   María  ")).toBe("Ana María");
  });

  it("normaliza a NFC", () => {
    const decomposed = "Jose\u0301";
    expect(normalizeDisplayName(decomposed)).toBe("José");
  });
});

describe("validateDisplayName", () => {
  it("acepta un nombre normalizado", () => {
    const result = validateDisplayName("  Ana   María ");
    expect(result).toEqual({ ok: true, value: "Ana María" });
  });

  it("cuenta símbolos compuestos como un carácter", () => {
    expect(validateDisplayName("🦊🦊")).toEqual({ ok: true, value: "🦊🦊" });
  });

  it("rechaza valores que no son texto", () => {
    const result = validateDisplayName(42);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("INVALID_DISPLAY_NAME");
  });

  it("rechaza nombres demasiado cortos", () => {
    expect(validateDisplayName(" A ").ok).toBe(false);
  });

  it("rechaza nombres demasiado largos", () => {
    expect(validateDisplayName("a".repeat(21)).ok).toBe(false);
    expect(validateDisplayName("a".repeat(20)).ok).toBe(true);
  });

  it("rechaza caracteres de control", () => {
    expect(validateDisplayName("Ana\u0000María").ok).toBe(false);
    expect(validateDisplayName("Ana\nMaría").ok).toBe(false);
  });
});
