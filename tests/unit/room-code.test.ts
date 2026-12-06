import { describe, expect, it } from "vitest";

import {
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from "../../shared/room-code";

describe("generateRoomCode", () => {
  it("genera códigos del alfabeto y longitud esperados", () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      for (const char of code) {
        expect(ROOM_CODE_ALPHABET).toContain(char);
      }
      expect(isValidRoomCode(code)).toBe(true);
    }
  });

  it("evita caracteres ambiguos", () => {
    for (const char of ["O", "0", "I", "1"]) {
      expect(ROOM_CODE_ALPHABET).not.toContain(char);
    }
  });
});

describe("normalizeRoomCode", () => {
  it("acepta minúsculas y espacios alrededor", () => {
    expect(normalizeRoomCode(" abc234 ")).toBe("ABC234");
  });

  it("rechaza longitudes incorrectas", () => {
    expect(normalizeRoomCode("ABC23")).toBeNull();
    expect(normalizeRoomCode("ABC2345")).toBeNull();
  });

  it("rechaza caracteres fuera del alfabeto", () => {
    expect(normalizeRoomCode("ABC23O")).toBeNull();
    expect(normalizeRoomCode("ABC230")).toBeNull();
    expect(normalizeRoomCode("ABC-23")).toBeNull();
  });

  it("rechaza valores que no son texto", () => {
    expect(normalizeRoomCode(123456)).toBeNull();
    expect(normalizeRoomCode(null)).toBeNull();
  });
});

describe("isValidRoomCode", () => {
  it("solo acepta códigos canónicos", () => {
    expect(isValidRoomCode("ABC234")).toBe(true);
    expect(isValidRoomCode("abc234")).toBe(false);
    expect(isValidRoomCode("ABC23O")).toBe(false);
  });
});
