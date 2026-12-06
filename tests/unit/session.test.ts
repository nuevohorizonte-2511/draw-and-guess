import { describe, expect, it } from "vitest";

import {
  clearSessionCookie,
  createSessionToken,
  decodeBase64Url,
  encodeBase64Url,
  parseCookies,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "../../worker/auth/session";

const SECRET = "test-secret-not-for-production";
const PLAYER_ID = "11111111-2222-3333-4444-555555555555";

describe("base64url", () => {
  it("codifica y decodifica bytes sin relleno", () => {
    for (const length of [0, 1, 2, 3, 4, 5, 10, 64]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37) % 256);
      const encoded = encodeBase64Url(bytes);
      expect(encoded).not.toContain("=");
      expect(encoded).not.toMatch(/[+/]/);
      expect(decodeBase64Url(encoded)).toEqual(bytes);
    }
  });

  it("rechaza caracteres fuera del alfabeto", () => {
    expect(decodeBase64Url("abc$")).toBeNull();
    expect(decodeBase64Url("a")).toBeNull();
  });
});

describe("sesión firmada", () => {
  it("emite y verifica un token válido", async () => {
    const now = 1_700_000_000_000;
    const token = await createSessionToken(PLAYER_ID, SECRET, now);
    const payload = await verifySessionToken(token, SECRET, now + 1_000);

    expect(payload).toMatchObject({ v: 1, playerId: PLAYER_ID, issuedAt: now });
  });

  it("rechaza un secreto distinto", async () => {
    const token = await createSessionToken(PLAYER_ID, SECRET);
    expect(await verifySessionToken(token, "otro-secreto")).toBeNull();
  });

  it("rechaza una carga manipulada", async () => {
    const token = await createSessionToken(PLAYER_ID, SECRET);
    const [version, , signature] = token.split(".");
    const forgedPayload = encodeBase64Url(
      new TextEncoder().encode(
        JSON.stringify({ v: 1, playerId: "otro", issuedAt: Date.now(), expiresAt: Date.now() + 1000 }),
      ),
    );
    expect(await verifySessionToken(`${version}.${forgedPayload}.${signature}`, SECRET)).toBeNull();
  });

  it("rechaza tokens caducados", async () => {
    const now = 1_700_000_000_000;
    const token = await createSessionToken(PLAYER_ID, SECRET, now);
    expect(await verifySessionToken(token, SECRET, now + 31 * 24 * 60 * 60 * 1000)).toBeNull();
  });

  it("rechaza tokens emitidos en el futuro", async () => {
    const now = 1_700_000_000_000;
    const token = await createSessionToken(PLAYER_ID, SECRET, now);
    expect(await verifySessionToken(token, SECRET, now - 120_000)).toBeNull();
  });

  it("rechaza formatos malformados", async () => {
    expect(await verifySessionToken("", SECRET)).toBeNull();
    expect(await verifySessionToken("v1.abc", SECRET)).toBeNull();
    expect(await verifySessionToken("v2.abc.def", SECRET)).toBeNull();
    const valid = await createSessionToken(PLAYER_ID, SECRET);
    expect(await verifySessionToken(`${valid}tampered`, SECRET)).toBeNull();
  });
});

describe("cookies", () => {
  it("parsea varias cookies y descarta segmentos inválidos", () => {
    const cookies = parseCookies(`a=1; ${SESSION_COOKIE_NAME}=abc.def.ghi; malformed; b=2`);
    expect(cookies.get("a")).toBe("1");
    expect(cookies.get(SESSION_COOKIE_NAME)).toBe("abc.def.ghi");
    expect(cookies.get("b")).toBe("2");
    expect(cookies.size).toBe(3);
  });

  it("devuelve un mapa vacío sin cabecera", () => {
    expect(parseCookies(null).size).toBe(0);
  });

  it("serializa la cookie con atributos seguros", () => {
    const cookie = serializeSessionCookie("token", true);
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=token`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Secure");
  });

  it("omite Secure fuera de HTTPS", () => {
    expect(serializeSessionCookie("token", false)).not.toContain("Secure");
  });

  it("borra la cookie con Max-Age=0", () => {
    expect(clearSessionCookie(true)).toContain("Max-Age=0");
  });
});
