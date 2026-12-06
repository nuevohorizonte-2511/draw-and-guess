import { DurableObject } from "cloudflare:workers";

import {
  CANVAS_MAX_STROKES,
  type CanvasStroke,
  type DrawPoint,
  type DrawStrokeInput,
} from "../../shared/canvas";
import {
  parseRoomClientMessage,
  ROOM_CAPACITY,
  ROOM_CLOSE_CODES,
  ROOM_PROTOCOL_VERSION,
  type RoomErrorCode,
  type RoomPlayerView,
  type RoomServerMessage,
  type RoomStatus,
} from "../../shared/room-protocol";

const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;
const HOST_TRANSFER_GRACE_MS = 60 * 1000;
const MESSAGE_LIMIT = 30;
const DRAW_MESSAGE_LIMIT = 150;
const MESSAGE_WINDOW_MS = 10_000;
// El snapshot se recorta por el final si el lienzo acumulado supera este
// tamaño; evita enviar mensajes WebSocket inmanejables tras un uso intenso.
const CANVAS_SNAPSHOT_MAX_BYTES = 512 * 1024;

interface LobbyRow extends Record<string, SqlStorageValue> {
  room_id: string;
  code: string;
  host_player_id: string;
  status: RoomStatus;
  capacity: number;
  created_at: number;
  last_activity_at: number;
  host_grace_until: number | null;
  expires_at: number | null;
}

interface MemberRow extends Record<string, SqlStorageValue> {
  player_id: string;
  display_name: string;
  avatar_id: string;
  joined_at: number;
  connected: number;
  last_seen_at: number;
}

interface ConnectionAttachment {
  playerId: string;
}

interface CanvasStateRow extends Record<string, SqlStorageValue> {
  sequence: number;
}

interface CanvasStrokeRow extends Record<string, SqlStorageValue> {
  sequence: number;
  stroke_id: string;
  tool: string;
  color: string;
  width: number;
  points: string;
}

interface InitBody {
  roomId: string;
  code: string;
  hostPlayerId: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Durable Object por sala. Autoridad del lobby: miembros, presencia,
 * anfitrión, capacidad y expiración.
 */
export class GameRoom extends DurableObject<Env> {
  private messageWindows = new Map<string, { count: number; resetAt: number }>();
  private drawWindows = new Map<string, { count: number; resetAt: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS lobby (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           room_id TEXT NOT NULL,
           code TEXT NOT NULL,
           host_player_id TEXT NOT NULL,
           status TEXT NOT NULL,
           capacity INTEGER NOT NULL,
           created_at INTEGER NOT NULL,
           last_activity_at INTEGER NOT NULL,
           host_grace_until INTEGER,
           expires_at INTEGER
         )`,
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS members (
           player_id TEXT PRIMARY KEY,
           display_name TEXT NOT NULL,
           avatar_id TEXT NOT NULL,
           joined_at INTEGER NOT NULL,
           connected INTEGER NOT NULL DEFAULT 0,
           last_seen_at INTEGER NOT NULL
         )`,
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS canvas_state (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           sequence INTEGER NOT NULL
         )`,
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS canvas_strokes (
           sequence INTEGER PRIMARY KEY,
           stroke_id TEXT NOT NULL,
           tool TEXT NOT NULL,
           color TEXT NOT NULL,
           width INTEGER NOT NULL,
           points TEXT NOT NULL
         )`,
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO canvas_state (id, sequence) VALUES (1, 0) ON CONFLICT(id) DO NOTHING",
      );
    });
  }

  async fetch(request: Request): Promise<Response> {
    const pathname = new URL(request.url).pathname;

    if (pathname === "/init") return this.handleInit(request);
    if (pathname === "/info") return this.handleInfo(request);
    if (pathname === "/ws") return this.handleSocket(request);

    return json({ error: "NOT_FOUND" }, 404);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const playerId = this.attachmentPlayerId(ws);
    if (playerId === null) {
      this.closeQuietly(ws, ROOM_CLOSE_CODES.unauthorized, "Sin identidad");
      return;
    }

    if (typeof message !== "string") {
      this.sendError(ws, "BAD_MESSAGE", "Solo se aceptan mensajes de texto JSON.");
      return;
    }

    const parsed = parseRoomClientMessage(message);
    if (!parsed.ok) {
      // Los mensajes inválidos también consumen la cuota general para
      // evitar que un cliente pueda inundar el Durable Object.
      if (!this.consumeMessageQuota(playerId)) {
        this.sendError(ws, "RATE_LIMITED", "Demasiados mensajes seguidos.");
        return;
      }
      this.sendError(ws, parsed.code, parsed.message, parsed.requestId);
      return;
    }

    const isDrawing =
      parsed.message.type === "DRAW_STROKE" || parsed.message.type === "DRAW_CLEAR";
    const withinQuota = isDrawing
      ? this.consumeDrawQuota(playerId)
      : this.consumeMessageQuota(playerId);

    if (!withinQuota) {
      this.sendError(ws, "RATE_LIMITED", "Demasiados mensajes seguidos.");
      return;
    }

    switch (parsed.message.type) {
      case "PING":
        this.send(ws, { type: "PONG", version: ROOM_PROTOCOL_VERSION, serverTime: Date.now() });
        return;
      case "LEAVE_ROOM":
        await this.removeMember(playerId, "left");
        return;
      case "HOST_KICK_PLAYER":
        await this.kickPlayer(playerId, parsed.message.targetPlayerId, parsed.message.requestId);
        return;
      case "DRAW_STROKE":
        this.handleDrawStroke(ws, playerId, parsed.message.stroke);
        return;
      case "DRAW_CLEAR":
        this.handleDrawClear(ws, playerId, parsed.message.requestId);
        return;
      case "CANVAS_REQUEST":
        this.sendCanvasSnapshot(ws);
        return;
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    // Responder al frame de cierre completa el handshake; sin esto el
    // cliente puede quedarse en CLOSING indefinidamente.
    if (wasClean) {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
        this.closeQuietly(ws, code, reason);
      } else {
        this.closeQuietly(ws, 1000, "");
      }
    }

    await this.handleDisconnect(ws);
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error("Room WebSocket error", error);
    await this.handleDisconnect(ws);
  }

  async alarm(): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const now = Date.now();

    if (lobby.host_grace_until !== null && lobby.host_grace_until <= now) {
      await this.resolveHostTransfer(lobby, now);
    }

    const current = this.readLobby();
    if (current === null) return;

    if (
      current.expires_at !== null &&
      current.expires_at <= now &&
      this.ctx.getWebSockets().length === 0
    ) {
      await this.closeRoom();
      return;
    }

    await this.scheduleNextAlarm();
  }

  // --- HTTP interno -------------------------------------------------------

  private async handleInit(request: Request): Promise<Response> {
    if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "BAD_JSON" }, 400);
    }

    if (typeof body !== "object" || body === null) return json({ error: "BAD_JSON" }, 400);
    const data = body as Partial<InitBody>;

    if (
      typeof data.roomId !== "string" ||
      data.roomId.length === 0 ||
      data.roomId.length > 64 ||
      typeof data.code !== "string" ||
      data.code.length !== 6 ||
      typeof data.hostPlayerId !== "string" ||
      data.hostPlayerId.length === 0 ||
      data.hostPlayerId.length > 64
    ) {
      return json({ error: "BAD_INIT" }, 400);
    }

    if (this.readLobby() !== null) {
      return json({ ok: true, created: false });
    }

    const now = Date.now();
    this.ctx.storage.sql.exec(
      `INSERT INTO lobby
         (id, room_id, code, host_player_id, status, capacity, created_at, last_activity_at, host_grace_until, expires_at)
       VALUES (1, ?, ?, ?, 'WAITING', ?, ?, ?, NULL, ?)`,
      data.roomId,
      data.code,
      data.hostPlayerId,
      ROOM_CAPACITY,
      now,
      now,
      now + EMPTY_ROOM_TTL_MS,
    );
    // Un DO nuevo no debería tener lienzo, pero se limpia por si se
    // reutiliza el identificador tras un cierre.
    this.ctx.storage.sql.exec("DELETE FROM canvas_strokes");
    this.ctx.storage.sql.exec("UPDATE canvas_state SET sequence = 0 WHERE id = 1");

    await this.scheduleNextAlarm();
    return json({ ok: true, created: true }, 201);
  }

  private handleInfo(request: Request): Response {
    const lobby = this.readLobby();
    if (lobby === null) return json({ error: "ROOM_NOT_FOUND" }, 404);

    const playerId = request.headers.get("x-player-id");
    const members = this.readMembers();

    return json({
      exists: true,
      status: lobby.status,
      playerCount: members.length,
      connectedCount: members.filter((member) => member.connected === 1).length,
      capacity: lobby.capacity,
      isMember: playerId !== null && members.some((member) => member.player_id === playerId),
    });
  }

  private async handleSocket(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "EXPECTED_WEBSOCKET" }, 426);
    }

    const playerId = request.headers.get("x-player-id") ?? "";
    const encodedName = request.headers.get("x-player-name") ?? "";
    const avatarId = request.headers.get("x-player-avatar") ?? "";

    let displayName: string;
    try {
      displayName = decodeURIComponent(encodedName);
    } catch {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    if (
      playerId.length === 0 ||
      playerId.length > 64 ||
      encodedName.length === 0 ||
      encodedName.length > 240 ||
      displayName.length === 0 ||
      displayName.length > 40 ||
      avatarId.length === 0 ||
      avatarId.length > 32
    ) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    const lobby = this.readLobby();
    if (lobby === null) {
      return this.rejectUpgrade(ROOM_CLOSE_CODES.notFound, "La sala no existe.");
    }

    if (lobby.status !== "WAITING") {
      return this.rejectUpgrade(ROOM_CLOSE_CODES.closed, "La sala ya está cerrada.");
    }

    const before = this.readMembers();
    const alreadyMember = before.some((member) => member.player_id === playerId);
    if (!alreadyMember && before.length >= lobby.capacity) {
      return this.rejectUpgrade(
        ROOM_CLOSE_CODES.full,
        "La sala ha alcanzado el máximo de jugadores.",
      );
    }

    const result = this.joinMember(playerId, displayName, avatarId);
    if (result === "full") {
      return this.rejectUpgrade(
        ROOM_CLOSE_CODES.full,
        "La sala ha alcanzado el máximo de jugadores.",
      );
    }
    if (result === "closed") {
      return this.rejectUpgrade(ROOM_CLOSE_CODES.closed, "La sala ya está cerrada.");
    }

    const updated = this.readLobby();
    if (updated === null) {
      return this.rejectUpgrade(ROOM_CLOSE_CODES.notFound, "La sala no existe.");
    }

    // La conexión está autorizada: se acepta el socket y el nuevo cliente
    // recibe su snapshot mediante la difusión general.
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId } satisfies ConnectionAttachment);

    const members = this.readMembers();
    const me = members.find((member) => member.player_id === playerId);

    if (me !== undefined) {
      this.broadcast(
        {
          type: "PLAYER_JOINED",
          version: ROOM_PROTOCOL_VERSION,
          player: this.toView(me, updated),
          players: this.toViews(members, updated),
        },
        server,
      );
    }
    this.broadcastSnapshots();
    this.sendCanvasSnapshot(server);

    await this.scheduleNextAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- Acciones ----------------------------------------------------------

  private async kickPlayer(
    requesterId: string,
    targetPlayerId: string,
    requestId?: string,
  ): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    if (requesterId !== lobby.host_player_id) {
      const ws = this.socketFor(requesterId);
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el anfitrión puede expulsar jugadores.", requestId);
      }
      return;
    }

    const target = this.readMembers().find((member) => member.player_id === targetPlayerId);
    if (target === undefined) {
      const ws = this.socketFor(requesterId);
      if (ws !== null) {
        this.sendError(ws, "PLAYER_NOT_FOUND", "Ese jugador ya no está en la sala.", requestId);
      }
      return;
    }

    if (targetPlayerId === lobby.host_player_id) {
      const ws = this.socketFor(requesterId);
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "El anfitrión no puede expulsarse a sí mismo.", requestId);
      }
      return;
    }

    this.ctx.storage.sql.exec("DELETE FROM members WHERE player_id = ?", targetPlayerId);
    this.touchLobby();

    for (const socket of this.socketsOf(targetPlayerId)) {
      this.closeQuietly(socket, ROOM_CLOSE_CODES.kicked, "Expulsado por el anfitrión");
    }

    this.broadcast({
      type: "PLAYER_LEFT",
      version: ROOM_PROTOCOL_VERSION,
      playerId: targetPlayerId,
      reason: "kicked",
      players: this.toViews(this.readMembers(), this.readLobby() ?? lobby),
    });
    this.broadcastSnapshots();
    await this.scheduleNextAlarm();
  }

  private async removeMember(playerId: string, reason: "left"): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const member = this.readMembers().find((row) => row.player_id === playerId);
    if (member === undefined) return;

    this.ctx.storage.sql.exec("DELETE FROM members WHERE player_id = ?", playerId);
    this.touchLobby();

    for (const socket of this.socketsOf(playerId)) {
      this.closeQuietly(socket, 1000, "Salida voluntaria");
    }

    this.broadcast({
      type: "PLAYER_LEFT",
      version: ROOM_PROTOCOL_VERSION,
      playerId,
      reason,
      players: this.toViews(this.readMembers(), this.readLobby() ?? lobby),
    });
    this.broadcastSnapshots();
    await this.scheduleNextAlarm();
  }

  private handleDrawStroke(ws: WebSocket, playerId: string, input: DrawStrokeInput): void {
    if (this.authorizeDrawer(ws, playerId) === null) return;

    const stroke = this.ctx.storage.transactionSync((): CanvasStroke => {
      const sequence = this.nextCanvasSequence();
      this.ctx.storage.sql.exec(
        `INSERT INTO canvas_strokes (sequence, stroke_id, tool, color, width, points)
         VALUES (?, ?, ?, ?, ?, ?)`,
        sequence,
        input.strokeId,
        input.tool,
        input.color,
        input.width,
        JSON.stringify(input.points),
      );
      // Se conservan como máximo CANVAS_MAX_STROKES trazos recientes.
      this.ctx.storage.sql.exec(
        "DELETE FROM canvas_strokes WHERE sequence <= ?",
        sequence - CANVAS_MAX_STROKES,
      );
      this.touchLobby();
      return { ...input, sequence };
    });

    this.broadcast({ type: "DRAW_EVENT", version: ROOM_PROTOCOL_VERSION, stroke });
  }

  private handleDrawClear(ws: WebSocket, playerId: string, requestId?: string): void {
    if (this.authorizeDrawer(ws, playerId, requestId) === null) return;

    const sequence = this.ctx.storage.transactionSync(() => {
      const next = this.nextCanvasSequence();
      this.ctx.storage.sql.exec("DELETE FROM canvas_strokes");
      this.touchLobby();
      return next;
    });

    this.broadcast({ type: "CANVAS_CLEARED", version: ROOM_PROTOCOL_VERSION, sequence });
  }

  /** Durante la Fase 2 el anfitrión es el dibujante de práctica. */
  private authorizeDrawer(
    ws: WebSocket,
    playerId: string,
    requestId?: string,
  ): LobbyRow | null {
    const lobby = this.readLobby();
    if (lobby === null) return null;

    if (lobby.status !== "WAITING") {
      this.sendError(ws, "ROOM_CLOSED", "La sala ya no está abierta.", requestId);
      return null;
    }

    if (playerId !== lobby.host_player_id) {
      this.sendError(ws, "FORBIDDEN", "Solo el dibujante puede dibujar.", requestId);
      return null;
    }

    return lobby;
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const playerId = this.attachmentPlayerId(ws);
    if (playerId === null) return;

    const lobby = this.readLobby();
    if (lobby === null) return;

    const member = this.readMembers().find((row) => row.player_id === playerId);
    if (member === undefined) return;

    const now = Date.now();
    // Un mismo jugador puede tener varias pestañas; sigue presente
    // mientras le quede al menos una conexión.
    const stillConnected = this.socketsOf(playerId).some((socket) => socket !== ws);

    this.ctx.storage.sql.exec(
      "UPDATE members SET connected = ?, last_seen_at = ? WHERE player_id = ?",
      stillConnected ? 1 : 0,
      now,
      playerId,
    );

    if (stillConnected) return;

    // `webSocketClose` y `webSocketError` pueden dispararse para el mismo
    // socket. Si ya estaba desconectado, no se repite el evento.
    if (member.connected === 0) return;

    if (playerId === lobby.host_player_id) {
      this.ctx.storage.sql.exec(
        "UPDATE lobby SET host_grace_until = ? WHERE id = 1",
        now + HOST_TRANSFER_GRACE_MS,
      );
    }

    const remaining = this.ctx.getWebSockets().filter((socket) => socket !== ws).length;
    if (remaining === 0) {
      this.ctx.storage.sql.exec("UPDATE lobby SET expires_at = ? WHERE id = 1", now + EMPTY_ROOM_TTL_MS);
    }

    this.broadcast({
      type: "PLAYER_LEFT",
      version: ROOM_PROTOCOL_VERSION,
      playerId,
      reason: "disconnected",
      players: this.toViews(this.readMembers(), lobby),
    });
    this.broadcastSnapshots();
    await this.scheduleNextAlarm();
  }

  private async resolveHostTransfer(lobby: LobbyRow, now: number): Promise<void> {
    const members = this.readMembers();
    const host = members.find((member) => member.player_id === lobby.host_player_id);

    if (host !== undefined && host.connected === 1) {
      this.ctx.storage.sql.exec("UPDATE lobby SET host_grace_until = NULL WHERE id = 1");
      return;
    }

    const candidate = members
      .filter((member) => member.connected === 1 && member.player_id !== lobby.host_player_id)
      .sort((a, b) => a.joined_at - b.joined_at)[0];

    if (candidate === undefined) {
      this.ctx.storage.sql.exec("UPDATE lobby SET host_grace_until = NULL WHERE id = 1");
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE lobby SET host_player_id = ?, host_grace_until = NULL, last_activity_at = ? WHERE id = 1",
      candidate.player_id,
      now,
    );

    await this.env.DB.prepare("UPDATE rooms SET host_player_id = ?, last_activity_at = ? WHERE id = ?")
      .bind(candidate.player_id, now, lobby.room_id)
      .run();

    const updated = this.readLobby();
    if (updated === null) return;

    this.broadcast({
      type: "HOST_CHANGED",
      version: ROOM_PROTOCOL_VERSION,
      hostPlayerId: candidate.player_id,
      players: this.toViews(this.readMembers(), updated),
    });
    this.broadcastSnapshots();
  }

  private async closeRoom(): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    this.ctx.storage.sql.exec(
      "UPDATE lobby SET status = 'CLOSED', expires_at = NULL, host_grace_until = NULL WHERE id = 1",
    );
    this.ctx.storage.sql.exec("DELETE FROM canvas_strokes");

    await this.env.DB.prepare("UPDATE rooms SET status = 'closed', closed_at = ? WHERE id = ?")
      .bind(Date.now(), lobby.room_id)
      .run();

    this.broadcast({ type: "ROOM_CLOSED", version: ROOM_PROTOCOL_VERSION, reason: "expired" });

    for (const socket of this.ctx.getWebSockets()) {
      this.closeQuietly(socket, ROOM_CLOSE_CODES.closed, "Sala cerrada");
    }

    await this.ctx.storage.deleteAlarm();
  }

  // --- Persistencia y utilidades -----------------------------------------

  private readLobby(): LobbyRow | null {
    const row = this.ctx.storage.sql
      .exec<LobbyRow>(
        `SELECT room_id, code, host_player_id, status, capacity, created_at, last_activity_at,
                host_grace_until, expires_at
         FROM lobby WHERE id = 1`,
      )
      .toArray()[0];
    return row ?? null;
  }

  private readMembers(): MemberRow[] {
    return this.ctx.storage.sql
      .exec<MemberRow>(
        `SELECT player_id, display_name, avatar_id, joined_at, connected, last_seen_at
         FROM members ORDER BY joined_at ASC`,
      )
      .toArray();
  }

  private readCanvasSequence(): number {
    const row = this.ctx.storage.sql
      .exec<CanvasStateRow>("SELECT sequence FROM canvas_state WHERE id = 1")
      .toArray()[0];
    return row?.sequence ?? 0;
  }

  private nextCanvasSequence(): number {
    const next = this.readCanvasSequence() + 1;
    this.ctx.storage.sql.exec("UPDATE canvas_state SET sequence = ? WHERE id = 1", next);
    return next;
  }

  private readCanvasStrokes(): CanvasStroke[] {
    return this.ctx.storage.sql
      .exec<CanvasStrokeRow>(
        `SELECT sequence, stroke_id, tool, color, width, points
         FROM canvas_strokes ORDER BY sequence ASC`,
      )
      .toArray()
      .map((row) => ({
        sequence: row.sequence,
        strokeId: row.stroke_id,
        tool: row.tool === "eraser" ? "eraser" : "pen",
        color: row.color,
        width: row.width,
        points: JSON.parse(row.points) as DrawPoint[],
      }));
  }

  private sendCanvasSnapshot(ws: WebSocket): void {
    const lobby = this.readLobby();
    if (lobby === null) return;

    this.send(ws, {
      type: "CANVAS_SNAPSHOT",
      version: ROOM_PROTOCOL_VERSION,
      drawerId: lobby.status === "WAITING" ? lobby.host_player_id : null,
      sequence: this.readCanvasSequence(),
      strokes: this.fitSnapshotStrokes(this.readCanvasStrokes()),
    });
  }

  /** Conserva los trazos más recientes que caben en el presupuesto. */
  private fitSnapshotStrokes(strokes: CanvasStroke[]): CanvasStroke[] {
    let total = 0;
    let firstIndex = strokes.length;

    for (let index = strokes.length - 1; index >= 0; index -= 1) {
      const size = JSON.stringify(strokes[index]).length + 1;
      if (total + size > CANVAS_SNAPSHOT_MAX_BYTES) break;
      total += size;
      firstIndex = index;
    }

    return firstIndex === 0 ? strokes : strokes.slice(firstIndex);
  }

  private touchLobby(): void {
    this.ctx.storage.sql.exec(
      "UPDATE lobby SET last_activity_at = ?, expires_at = NULL WHERE id = 1",
      Date.now(),
    );
  }

  private joinMember(playerId: string, displayName: string, avatarId: string): "ok" | "full" | "closed" {
    return this.ctx.storage.transactionSync(() => {
      const lobby = this.readLobby();
      if (lobby === null || lobby.status !== "WAITING") return "closed" as const;

      const members = this.readMembers();
      const existing = members.find((member) => member.player_id === playerId);
      if (existing === undefined && members.length >= lobby.capacity) return "full" as const;

      const now = Date.now();
      this.ctx.storage.sql.exec(
        `INSERT INTO members (player_id, display_name, avatar_id, joined_at, connected, last_seen_at)
         VALUES (?, ?, ?, ?, 1, ?)
         ON CONFLICT(player_id) DO UPDATE SET
           display_name = excluded.display_name,
           avatar_id = excluded.avatar_id,
           connected = 1,
           last_seen_at = excluded.last_seen_at`,
        playerId,
        displayName,
        avatarId,
        now,
        now,
      );

      this.ctx.storage.sql.exec(
        `UPDATE lobby
         SET last_activity_at = ?, expires_at = NULL,
             host_grace_until = CASE WHEN host_player_id = ? THEN NULL ELSE host_grace_until END
         WHERE id = 1`,
        now,
        playerId,
      );

      return "ok" as const;
    });
  }

  private async scheduleNextAlarm(): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null || lobby.status !== "WAITING") {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const now = Date.now();
    const deadlines: number[] = [];
    if (lobby.host_grace_until !== null && lobby.host_grace_until > now) {
      deadlines.push(lobby.host_grace_until);
    }
    if (lobby.expires_at !== null && lobby.expires_at > now) {
      deadlines.push(lobby.expires_at);
    }

    if (deadlines.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  private toView(member: MemberRow, lobby: LobbyRow): RoomPlayerView {
    return {
      id: member.player_id,
      displayName: member.display_name,
      avatarId: member.avatar_id,
      isHost: member.player_id === lobby.host_player_id,
      connected: member.connected === 1,
    };
  }

  private toViews(members: MemberRow[], lobby: LobbyRow): RoomPlayerView[] {
    return members.map((member) => this.toView(member, lobby));
  }

  private snapshotMessage(
    lobby: LobbyRow,
    members: MemberRow[],
    playerId: string,
  ): RoomServerMessage {
    const drawerId = lobby.status === "WAITING" ? lobby.host_player_id : null;

    return {
      type: "ROOM_SNAPSHOT",
      version: ROOM_PROTOCOL_VERSION,
      code: lobby.code,
      status: lobby.status,
      capacity: lobby.capacity,
      you: {
        playerId,
        isHost: playerId === lobby.host_player_id,
        canDraw: playerId === drawerId,
      },
      drawerId,
      players: this.toViews(members, lobby),
      serverTime: Date.now(),
    };
  }

  private broadcastSnapshots(): void {
    const lobby = this.readLobby();
    if (lobby === null) return;
    const members = this.readMembers();

    for (const socket of this.ctx.getWebSockets()) {
      const playerId = this.attachmentPlayerId(socket);
      if (playerId === null) continue;
      this.send(socket, this.snapshotMessage(lobby, members, playerId));
    }
  }

  private broadcast(message: RoomServerMessage, except?: WebSocket): void {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      try {
        socket.send(payload);
      } catch {
        // Una conexión cerrada no debe impedir la difusión al resto.
      }
    }
  }

  private send(ws: WebSocket, message: RoomServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // La conexión pudo cerrarse entre la validación y el envío.
    }
  }

  private sendError(
    ws: WebSocket,
    code: RoomErrorCode,
    message: string,
    requestId?: string,
  ): void {
    this.send(ws, {
      type: "ERROR",
      version: ROOM_PROTOCOL_VERSION,
      code,
      message,
      ...(requestId === undefined ? {} : { requestId }),
    });
  }

  /**
   * Rechaza el upgrade entregando el código de cierre al cliente. El
   * socket se acepta para que el runtime pueda transmitir el cierre; la
   * respuesta `webSocketClose` completa el handshake.
   */
  private rejectUpgrade(closeCode: number, message: string): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    this.closeQuietly(server, closeCode, message);
    return new Response(null, { status: 101, webSocket: client });
  }

  private closeQuietly(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason.slice(0, 120));
    } catch {
      // La conexión ya puede estar cerrada.
    }
  }

  private attachmentPlayerId(ws: WebSocket): string | null {
    const attachment = ws.deserializeAttachment() as ConnectionAttachment | null;
    return attachment?.playerId ?? null;
  }

  private socketsOf(playerId: string): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => this.attachmentPlayerId(socket) === playerId);
  }

  private socketFor(playerId: string): WebSocket | null {
    return this.socketsOf(playerId)[0] ?? null;
  }

  private consumeMessageQuota(playerId: string): boolean {
    return this.consumeQuota(this.messageWindows, playerId, MESSAGE_LIMIT);
  }

  private consumeDrawQuota(playerId: string): boolean {
    return this.consumeQuota(this.drawWindows, playerId, DRAW_MESSAGE_LIMIT);
  }

  private consumeQuota(
    windows: Map<string, { count: number; resetAt: number }>,
    playerId: string,
    limit: number,
  ): boolean {
    const now = Date.now();
    const window = windows.get(playerId);

    if (window === undefined || window.resetAt <= now) {
      windows.set(playerId, { count: 1, resetAt: now + MESSAGE_WINDOW_MS });
      return true;
    }

    if (window.count >= limit) return false;

    window.count += 1;
    return true;
  }
}
