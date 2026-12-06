/**
 * Lienzo lógico compartido por cliente, Worker, Durable Object y pruebas.
 *
 * Las coordenadas son independientes del tamaño físico del canvas. El
 * cliente las obtiene desde el rectángulo visible y el servidor las
 * valida antes de aceptar cualquier trazo.
 */

export const CANVAS_WIDTH = 1000;
export const CANVAS_HEIGHT = 600;
export const CANVAS_BACKGROUND = "#ffffff";

export const CANVAS_MAX_POINTS_PER_BATCH = 256;
export const CANVAS_MAX_STROKES = 1_200;

export const DRAW_MIN_WIDTH = 1;
export const DRAW_MAX_WIDTH = 32;
export const DRAW_MIN_COLOR = "#000000";

export type DrawTool = "pen" | "eraser";

export interface DrawPoint {
  x: number;
  y: number;
}

export interface DrawStrokeInput {
  strokeId: string;
  tool: DrawTool;
  color: string;
  width: number;
  points: DrawPoint[];
}

/** Trazo confirmado y almacenado por el servidor. */
export interface CanvasStroke extends DrawStrokeInput {
  sequence: number;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/;
const STROKE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Redondea a dos decimales y evita `-0`. */
export function roundCoordinate(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Convierte coordenadas físicas del puntero al lienzo lógico. */
export function mapPointerToCanvas(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): DrawPoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };

  return clampDrawPoint(
    ((clientX - rect.left) / rect.width) * CANVAS_WIDTH,
    ((clientY - rect.top) / rect.height) * CANVAS_HEIGHT,
  );
}

/** Normaliza un punto a los límites del lienzo. */
export function clampDrawPoint(x: number, y: number): DrawPoint {
  return {
    x: roundCoordinate(Math.min(CANVAS_WIDTH, Math.max(0, x))),
    y: roundCoordinate(Math.min(CANVAS_HEIGHT, Math.max(0, y))),
  };
}

export function isValidDrawColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

export function isValidDrawWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= DRAW_MIN_WIDTH &&
    value <= DRAW_MAX_WIDTH
  );
}

export function isValidStrokeId(value: unknown): value is string {
  return typeof value === "string" && STROKE_ID.test(value);
}

export function isValidDrawPoint(value: unknown): value is DrawPoint {
  if (typeof value !== "object" || value === null) return false;
  const point = value as Record<string, unknown>;
  return (
    typeof point.x === "number" &&
    Number.isFinite(point.x) &&
    point.x >= 0 &&
    point.x <= CANVAS_WIDTH &&
    typeof point.y === "number" &&
    Number.isFinite(point.y) &&
    point.y >= 0 &&
    point.y <= CANVAS_HEIGHT
  );
}
