import { handlePocRequest } from "./api/poc";

export { GameRoom } from "./durable-objects/GameRoom";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/poc/")) {
      if (env.POC_ENABLED !== "true") {
        return Response.json({ error: "POC_DISABLED" }, { status: 404 });
      }
      return handlePocRequest(request, env);
    }

    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
