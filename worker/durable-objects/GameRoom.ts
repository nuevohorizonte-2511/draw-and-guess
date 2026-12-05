import { DurableObject } from "cloudflare:workers";

import {
  POC_PROTOCOL_VERSION,
  parsePocClientMessage,
  type PocErrorCode,
  type PocServerMessage,
} from "../../shared/poc-protocol";

interface ConnectionAttachment {
  connectionId: string;
}

const COUNTER_KEY = "poc_counter";
const ALARM_INTERVAL_MS = 30_000;

/**
 * Durable Object por sala. Es la autoridad del estado de la partida.
 *
 * En la Fase 0 solo implementa la prueba técnica: presencia, eco y un contador
 * persistente en SQLite. La lógica de juego llega en fases posteriores.
 *
 * Usa la Hibernation API (`ctx.acceptWebSocket`) para no facturar duración
 * mientras la sala permanece inactiva.
 */
export class GameRoom extends DurableObject<Env> {
  /**
   * Identificador de esta instancia en memoria. La POC lo expone para
   * comprobar que el objeto se evicta y se reanuda conservando los
   * WebSockets (Hibernation API).
   */
  private readonly instanceId = crypto.randomUUID();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS poc_state (
           key TEXT PRIMARY KEY,
           value INTEGER NOT NULL
         )`,
      );
    });
  }

  async fetch(request: Request): Promise<Response> {
    const pathname = new URL(request.url).pathname;

    if (pathname.endsWith("/ws")) {
      return this.handleWebSocket(request);
    }
    if (pathname.endsWith("/state")) {
      return this.handleState();
    }
    if (pathname.endsWith("/counter")) {
      if (request.method !== "POST") {
        return Response.json({ error: "METHOD_NOT_ALLOWED" }, { status: 405 });
      }
      return this.handleCounter();
    }

    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") {
      this.sendError(ws, "POC_BAD_JSON", "Solo se aceptan mensajes de texto JSON.");
      return;
    }

    const parsed = parsePocClientMessage(message);
    if (!parsed.ok) {
      this.sendError(ws, parsed.code, parsed.message);
      return;
    }

    const attachment = ws.deserializeAttachment() as ConnectionAttachment | null;
    this.broadcast({
      type: "POC_ECHO",
      version: POC_PROTOCOL_VERSION,
      fromConnectionId: attachment?.connectionId ?? "desconocido",
      instanceId: this.instanceId,
      text: parsed.message.text,
      serverTime: Date.now(),
    });
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // La conexión ya puede estar cerrada.
    }
    this.broadcastPresence();
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error("POC WebSocket error", error);
    try {
      ws.close(1011, "Error interno");
    } catch {
      // La conexión ya puede estar cerrada.
    }
    this.broadcastPresence();
  }

  async alarm(): Promise<void> {
    this.broadcast({
      type: "POC_TICK",
      version: POC_PROTOCOL_VERSION,
      serverTime: Date.now(),
      counter: this.readCounter(),
    });
    await this.scheduleAlarm();
  }

  private async handleWebSocket(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ error: "EXPECTED_WEBSOCKET" }, { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const connectionId = crypto.randomUUID();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connectionId } satisfies ConnectionAttachment);

    this.send(server, {
      type: "POC_WELCOME",
      version: POC_PROTOCOL_VERSION,
      connectionId,
      instanceId: this.instanceId,
      roomId: this.ctx.id.toString(),
      clientCount: this.ctx.getWebSockets().length,
      counter: this.readCounter(),
      serverTime: Date.now(),
    });
    this.broadcastPresence();
    await this.scheduleAlarm();

    return new Response(null, { status: 101, webSocket: client });
  }

  private async handleState(): Promise<Response> {
    return Response.json({
      roomId: this.ctx.id.toString(),
      instanceId: this.instanceId,
      clientCount: this.ctx.getWebSockets().length,
      counter: this.readCounter(),
      alarmAt: await this.ctx.storage.getAlarm(),
      serverTime: Date.now(),
    });
  }

  private async handleCounter(): Promise<Response> {
    const value = this.incrementCounter();
    this.broadcast({
      type: "POC_COUNTER",
      version: POC_PROTOCOL_VERSION,
      value,
      serverTime: Date.now(),
    });
    return Response.json({ value });
  }

  private readCounter(): number {
    const row = this.ctx.storage.sql
      .exec<{ value: number }>("SELECT value FROM poc_state WHERE key = ?", COUNTER_KEY)
      .toArray()[0];
    return row?.value ?? 0;
  }

  private incrementCounter(): number {
    const row = this.ctx.storage.sql
      .exec<{ value: number }>(
        `INSERT INTO poc_state (key, value) VALUES (?, 1)
         ON CONFLICT(key) DO UPDATE SET value = value + 1
         RETURNING value`,
        COUNTER_KEY,
      )
      .one();
    return row.value;
  }

  private broadcastPresence(): void {
    this.broadcast({
      type: "POC_PRESENCE",
      version: POC_PROTOCOL_VERSION,
      clientCount: this.ctx.getWebSockets().length,
    });
  }

  private broadcast(message: PocServerMessage): void {
    const payload = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // Una conexión cerrada no debe impedir la difusión al resto.
      }
    }
  }

  private send(ws: WebSocket, message: PocServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // La conexión puede haberse cerrado entre la validación y el envío.
    }
  }

  private sendError(ws: WebSocket, code: PocErrorCode, message: string): void {
    this.send(ws, { type: "POC_ERROR", version: POC_PROTOCOL_VERSION, code, message });
  }

  private async scheduleAlarm(): Promise<void> {
    if (this.ctx.getWebSockets().length === 0) {
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
  }
}
