/** Utilidades HTTP comunes del Worker. */

export function jsonResponse(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(status: number, code: string, message: string): Response {
  return jsonResponse({ error: { code, message } }, { status });
}

const MAX_JSON_BYTES = 4 * 1024;

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: number; code: string; message: string };

export async function readJsonBody(request: Request): Promise<JsonBodyResult> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > MAX_JSON_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "BODY_TOO_LARGE",
      message: "El cuerpo de la petición es demasiado grande.",
    };
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_JSON_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "BODY_TOO_LARGE",
      message: "El cuerpo de la petición es demasiado grande.",
    };
  }

  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, code: "BAD_JSON", message: "El cuerpo no es JSON válido." };
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
