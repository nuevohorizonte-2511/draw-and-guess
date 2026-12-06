import { describe, expect, it } from "vitest";

import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  clampDrawPoint,
  isValidDrawColor,
  isValidDrawPoint,
  isValidDrawWidth,
  isValidStrokeId,
  mapPointerToCanvas,
  roundCoordinate,
} from "../../shared/canvas";

describe("mapPointerToCanvas", () => {
  const rect = { left: 100, top: 50, width: 500, height: 300 };

  it("mapea las esquinas del rectángulo al lienzo lógico", () => {
    expect(mapPointerToCanvas(100, 50, rect)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToCanvas(600, 350, rect)).toEqual({
      x: CANVAS_WIDTH,
      y: CANVAS_HEIGHT,
    });
  });

  it("mapea el centro", () => {
    expect(mapPointerToCanvas(350, 200, rect)).toEqual({ x: 500, y: 300 });
  });

  it("recorta punteros fuera del rectángulo", () => {
    expect(mapPointerToCanvas(-50, -50, rect)).toEqual({ x: 0, y: 0 });
    expect(mapPointerToCanvas(2000, 2000, rect)).toEqual({
      x: CANVAS_WIDTH,
      y: CANVAS_HEIGHT,
    });
  });

  it("devuelve el origen si el rectángulo no tiene tamaño", () => {
    expect(mapPointerToCanvas(10, 10, { left: 0, top: 0, width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe("clampDrawPoint / roundCoordinate", () => {
  it("redondea a dos decimales", () => {
    expect(clampDrawPoint(10.123, 20.126)).toEqual({ x: 10.12, y: 20.13 });
  });

  it("normaliza el cero negativo", () => {
    expect(roundCoordinate(-0.001)).toBe(0);
    expect(clampDrawPoint(-0.001, -0.001)).toEqual({ x: 0, y: 0 });
  });

  it("recorta a los límites del lienzo", () => {
    expect(clampDrawPoint(5000, -5000)).toEqual({ x: CANVAS_WIDTH, y: 0 });
  });
});

describe("validadores de dibujo", () => {
  it("valida colores hexadecimales de seis dígitos", () => {
    expect(isValidDrawColor("#1b2433")).toBe(true);
    expect(isValidDrawColor("#FFFFFF")).toBe(false);
    expect(isValidDrawColor("#fff")).toBe(false);
    expect(isValidDrawColor("red")).toBe(false);
  });

  it("valida el grosor entero dentro del rango", () => {
    expect(isValidDrawWidth(1)).toBe(true);
    expect(isValidDrawWidth(32)).toBe(true);
    expect(isValidDrawWidth(0)).toBe(false);
    expect(isValidDrawWidth(33)).toBe(false);
    expect(isValidDrawWidth(4.5)).toBe(false);
    expect(isValidDrawWidth("4")).toBe(false);
  });

  it("valida identificadores seguros de trazo", () => {
    expect(isValidStrokeId("abc_DEF-123")).toBe(true);
    expect(isValidStrokeId("")).toBe(false);
    expect(isValidStrokeId("a".repeat(65))).toBe(false);
    expect(isValidStrokeId("a b")).toBe(false);
  });

  it("valida puntos dentro de los límites", () => {
    expect(isValidDrawPoint({ x: 0, y: 0 })).toBe(true);
    expect(isValidDrawPoint({ x: CANVAS_WIDTH, y: CANVAS_HEIGHT })).toBe(true);
    expect(isValidDrawPoint({ x: -1, y: 0 })).toBe(false);
    expect(isValidDrawPoint({ x: CANVAS_WIDTH + 1, y: 0 })).toBe(false);
    expect(isValidDrawPoint({ x: Number.NaN, y: 0 })).toBe(false);
    expect(isValidDrawPoint({ x: "1", y: 0 })).toBe(false);
    expect(isValidDrawPoint(null)).toBe(false);
  });
});
