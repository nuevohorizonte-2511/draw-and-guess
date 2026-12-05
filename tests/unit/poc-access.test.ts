import { describe, expect, it } from "vitest";

import { isPocAccessAllowed } from "../../worker/api/poc-access";

describe("isPocAccessAllowed", () => {
  it("acepta la clave correcta", () => {
    expect(isPocAccessAllowed("clave-secreta", "clave-secreta")).toBe(true);
  });

  it("rechaza una clave distinta", () => {
    expect(isPocAccessAllowed("otra-clave", "clave-secreta")).toBe(false);
  });

  it("rechaza claves con distinta longitud", () => {
    expect(isPocAccessAllowed("clave", "clave-secreta")).toBe(false);
  });

  it("rechaza cuando no se envía clave", () => {
    expect(isPocAccessAllowed(null, "clave-secreta")).toBe(false);
    expect(isPocAccessAllowed("", "clave-secreta")).toBe(false);
  });

  it("deniega todo si el servidor no tiene clave configurada", () => {
    expect(isPocAccessAllowed("cualquiera", undefined)).toBe(false);
    expect(isPocAccessAllowed("", "")).toBe(false);
  });
});
