import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import {
  CANVAS_BACKGROUND,
  CANVAS_HEIGHT,
  CANVAS_MAX_POINTS_PER_BATCH,
  CANVAS_WIDTH,
  DRAW_MAX_WIDTH,
  DRAW_MIN_WIDTH,
  mapPointerToCanvas,
  type CanvasStroke,
  type DrawPoint,
  type DrawStrokeInput,
  type DrawTool,
} from "../../../shared/canvas";

const FLUSH_INTERVAL_MS = 80;

const PALETTE = [
  { color: "#1b2433", label: "Negro" },
  { color: "#c0392b", label: "Rojo" },
  { color: "#e67e22", label: "Naranja" },
  { color: "#c9a227", label: "Mostaza" },
  { color: "#1f8a5f", label: "Verde" },
  { color: "#2f4fd0", label: "Azul" },
  { color: "#8e44ad", label: "Morado" },
  { color: "#7f4a26", label: "Marrón" },
];

export interface DrawingCanvasProps {
  canDraw: boolean;
  drawerName: string | null;
  strokes: CanvasStroke[];
  revision: number;
  /** Sustituye el texto de ayuda por defecto (práctica o partida). */
  statusText?: string;
  onStroke: (stroke: DrawStrokeInput) => void;
  onClear: () => void;
}

type PaintableStroke = Pick<CanvasStroke, "tool" | "color" | "width" | "points">;

function paintColor(stroke: Pick<PaintableStroke, "tool" | "color">): string {
  return stroke.tool === "eraser" ? CANVAS_BACKGROUND : stroke.color;
}

function paintStroke(ctx: CanvasRenderingContext2D, stroke: PaintableStroke): void {
  const [first, ...rest] = stroke.points;
  if (first === undefined) return;

  const color = paintColor(stroke);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (rest.length === 0) {
    ctx.beginPath();
    ctx.arc(first.x, first.y, Math.max(stroke.width / 2, 0.6), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const point of rest) ctx.lineTo(point.x, point.y);
  ctx.stroke();
}

function paintSegment(
  ctx: CanvasRenderingContext2D,
  stroke: PaintableStroke,
  from: DrawPoint,
  to: DrawPoint,
): void {
  const color = paintColor(stroke);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (from.x === to.x && from.y === to.y) {
    ctx.beginPath();
    ctx.arc(to.x, to.y, Math.max(stroke.width / 2, 0.6), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

function pointerPosition(
  event: ReactPointerEvent<HTMLCanvasElement>,
): DrawPoint | null {
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return mapPointerToCanvas(event.clientX, event.clientY, rect);
}

export function DrawingCanvas({
  canDraw,
  drawerName,
  strokes,
  revision,
  statusText,
  onStroke,
  onClear,
}: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pendingRef = useRef<DrawStrokeInput[]>([]);
  const activeRef = useRef<DrawStrokeInput | null>(null);
  const drawingRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const lastFlushRef = useRef(0);
  const lastRevisionRef = useRef(revision);
  const onStrokeRef = useRef(onStroke);

  const [tool, setTool] = useState<DrawTool>("pen");
  const [color, setColor] = useState(PALETTE[0].color);
  const [width, setWidth] = useState(4);

  useEffect(() => {
    onStrokeRef.current = onStroke;
  }, [onStroke]);

  // Redibuja el estado confirmado y los lotes locales aún no confirmados.
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx === null || ctx === undefined) return;

    if (lastRevisionRef.current !== revision) {
      lastRevisionRef.current = revision;
      pendingRef.current = [];
      activeRef.current = null;
      drawingRef.current = false;
    }

    const committedIds = new Set(strokes.map((stroke) => stroke.strokeId));
    pendingRef.current = pendingRef.current.filter(
      (stroke) => !committedIds.has(stroke.strokeId),
    );

    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.fillStyle = CANVAS_BACKGROUND;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    for (const stroke of strokes) paintStroke(ctx, stroke);
    for (const stroke of pendingRef.current) paintStroke(ctx, stroke);
  }, [revision, strokes]);

  useEffect(() => {
    if (canDraw) return;
    activeRef.current = null;
    drawingRef.current = false;
    pointerIdRef.current = null;
  }, [canDraw]);

  const flushActive = (continueStroke: boolean): void => {
    const active = activeRef.current;
    if (active === null || active.points.length === 0) return;

    onStrokeRef.current({
      ...active,
      points: active.points.map((point) => ({ ...point })),
    });

    if (continueStroke) {
      const last = active.points[active.points.length - 1];
      const next: DrawStrokeInput = {
        ...active,
        strokeId: crypto.randomUUID(),
        points: [last],
      };
      activeRef.current = next;
      pendingRef.current.push(next);
    } else {
      activeRef.current = null;
    }

    lastFlushRef.current = Date.now();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!canDraw || event.button !== 0 || drawingRef.current) return;

    const point = pointerPosition(event);
    if (point === null) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerIdRef.current = event.pointerId;
    drawingRef.current = true;

    const active: DrawStrokeInput = {
      strokeId: crypto.randomUUID(),
      tool,
      color: tool === "eraser" ? CANVAS_BACKGROUND : color,
      width,
      points: [point],
    };
    activeRef.current = active;
    pendingRef.current.push(active);
    lastFlushRef.current = Date.now();

    const ctx = canvasRef.current?.getContext("2d");
    if (ctx !== null && ctx !== undefined) paintSegment(ctx, active, point, point);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!drawingRef.current || event.pointerId !== pointerIdRef.current) return;

    const active = activeRef.current;
    if (active === null) return;

    const point = pointerPosition(event);
    if (point === null) return;

    const last = active.points[active.points.length - 1];
    if (last.x === point.x && last.y === point.y) return;

    const ctx = canvasRef.current?.getContext("2d");
    if (ctx !== null && ctx !== undefined) paintSegment(ctx, active, last, point);

    active.points.push(point);

    if (
      active.points.length >= CANVAS_MAX_POINTS_PER_BATCH ||
      Date.now() - lastFlushRef.current >= FLUSH_INTERVAL_MS
    ) {
      flushActive(true);
    }
  };

  const finishStroke = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (event.pointerId !== pointerIdRef.current) return;

    drawingRef.current = false;
    pointerIdRef.current = null;
    flushActive(false);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const helpId = "canvas-help";
  const status =
    statusText ??
    (canDraw
      ? "Es tu turno de práctica: dibuja con el puntero o el dedo."
      : drawerName === null
        ? "Esperando al dibujante de práctica…"
        : `${drawerName} está dibujando. Puedes observar en tiempo real.`);

  return (
    <div className="drawing">
      {canDraw ? (
        <div className="draw-tools" role="toolbar" aria-label="Herramientas de dibujo">
          <div className="draw-tools__group" role="group" aria-label="Herramienta">
            <button
              type="button"
              className={`tool-button${tool === "pen" ? " tool-button--active" : ""}`}
              aria-pressed={tool === "pen"}
              onClick={() => setTool("pen")}
            >
              Pincel
            </button>
            <button
              type="button"
              className={`tool-button${tool === "eraser" ? " tool-button--active" : ""}`}
              aria-pressed={tool === "eraser"}
              onClick={() => setTool("eraser")}
            >
              Borrador
            </button>
          </div>

          <div className="color-palette" role="group" aria-label="Color del pincel">
            {PALETTE.map((entry) => (
              <button
                key={entry.color}
                type="button"
                className={`color-swatch${color === entry.color ? " color-swatch--active" : ""}`}
                style={{ backgroundColor: entry.color }}
                aria-label={entry.label}
                aria-pressed={color === entry.color}
                onClick={() => {
                  setColor(entry.color);
                  setTool("pen");
                }}
              />
            ))}
          </div>

          <label className="width-control">
            <span>Grosor</span>
            <input
              type="range"
              min={DRAW_MIN_WIDTH}
              max={DRAW_MAX_WIDTH}
              step={1}
              value={width}
              onChange={(event) => setWidth(Number(event.target.value))}
            />
            <output>{width}</output>
          </label>

          <button type="button" className="button--secondary button--small" onClick={onClear}>
            Limpiar lienzo
          </button>
        </div>
      ) : null}

      <canvas
        ref={canvasRef}
        className={`drawing-canvas${canDraw ? "" : " drawing-canvas--readonly"}`}
        width={CANVAS_WIDTH}
        height={CANVAS_HEIGHT}
        role="img"
        aria-label={canDraw ? "Lienzo de dibujo" : "Lienzo de dibujo en modo observador"}
        aria-describedby={helpId}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
      />

      <p id={helpId} className="hint" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
