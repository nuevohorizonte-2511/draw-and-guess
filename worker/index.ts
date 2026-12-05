import { isPocAccessAllowed } from "./api/poc-access";
import { handlePocRequest } from "./api/poc";

export { GameRoom } from "./durable-objects/GameRoom";

/**
 * La clave puede viajar en `?key=` (necesario para el WebSocket del
 * navegador) o en la cabecera `x-poc-key` (peticiones HTTP).
 */
function readProvidedKey(request: Request, url: URL): string | null {
  const fromQuery = url.searchParams.get("key");
  if (fromQuery !== null && fromQuery.length > 0) return fromQuery;
  const fromHeader = request.headers.get("x-poc-key");
  if (fromHeader !== null && fromHeader.length > 0) return fromHeader;
  return null;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/poc/")) {
      // Se responde 404 en todos los casos para no revelar que la ruta existe.
      if (env.POC_ENABLED !== "true") {
        return Response.json({ error: "NOT_FOUND" }, { status: 404 });
      }
      const provided = readProvidedKey(request, url);
      if (!isPocAccessAllowed(provided, env.POC_ACCESS_KEY)) {
        return Response.json({ error: "NOT_FOUND" }, { status: 404 });
      }
      return handlePocRequest(request, env);
    }

    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
