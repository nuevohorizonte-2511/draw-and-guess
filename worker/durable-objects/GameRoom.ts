import { DurableObject } from "cloudflare:workers";

import {
  CANVAS_MAX_STROKES,
  type CanvasStroke,
  type DrawPoint,
  type DrawStrokeInput,
} from "../../shared/canvas";
import {
  CHAT_MAX_LENGTH,
  CUSTOM_WORDS_MAX,
  ROUND_RESULTS_MS,
  TEAM_IDS,
  TEAM_NAMES,
  WORD_OPTIONS_COUNT,
  WORD_SELECTION_MS,
  allGuessersCorrect,
  autoAssignTeams as assignTeamsBalanced,
  buildWordMask,
  countWordLetters,
  interleaveTeams,
  matchWinners,
  normalizeGuess,
  parseCustomWord,
  roundForTurn,
  scoreForDrawer,
  scoreForGuess,
  turnDrawerIndex,
  type CustomWordMode,
  type DifficultyFilter,
  type GameMode,
  type GamePhase,
  type GameScoreView,
  type GameSettings,
  type GameView,
  type RoundResultView,
  type TeamId,
  type TeamScoreView,
  type WordOptionView,
} from "../../shared/game";
import {
  parseRoomClientMessage,
  ROOM_CAPACITY,
  ROOM_CLOSE_CODES,
  ROOM_PROTOCOL_VERSION,
  type ChatEventKind,
  type ChatEventView,
  type RoomCustomWordView,
  type RoomErrorCode,
  type RoomPlayerView,
  type RoomServerMessage,
  type RoomStatus,
} from "../../shared/room-protocol";
import {
  buildWordPool,
  hintDeadlines,
  hintsForElapsed,
  pickWordOptions,
  unusedWordEntries,
  type WordOption,
} from "../game/logic";
import {
  connectedPlayerIds,
  hasOtherConnection,
  type SocketPresence,
} from "../game/presence";
import { WORD_BANK } from "../game/words";

const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;
const HOST_TRANSFER_GRACE_MS = 60 * 1000;
// Latido de transporte: el runtime responde sin despertar al Durable
// Object, de modo que la conexión sigue viva durante la hibernación.
const HEARTBEAT_REQUEST = "ping";
const HEARTBEAT_RESPONSE = "pong";
const MESSAGE_LIMIT = 30;
const DRAW_MESSAGE_LIMIT = 150;
const MESSAGE_WINDOW_MS = 10_000;
// El snapshot se recorta por el final si el lienzo acumulado supera este
// tamaño; evita enviar mensajes WebSocket inmanejables tras un uso intenso.
const CANVAS_SNAPSHOT_MAX_BYTES = 512 * 1024;
const DEFAULT_AVATAR_ID = "zorro";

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
  team_id: TeamId | null;
}

interface GameRow extends Record<string, SqlStorageValue> {
  id: number;
  phase: GamePhase;
  mode: GameMode;
  round: number;
  total_turns: number;
  rounds: number;
  turn: number;
  turn_seconds: number;
  categories_json: string;
  difficulty: DifficultyFilter;
  custom_word_mode: CustomWordMode;
  drawer_id: string;
  word: string;
  category: string;
  options_json: string;
  phase_ends_at: number | null;
  revealed_json: string;
  correct_json: string;
  round_result_json: string | null;
  winner_ids_json: string;
  used_words_json: string;
  started_at: number;
}

interface GamePlayerRow extends Record<string, SqlStorageValue> {
  player_id: string;
  position: number;
  points: number;
  correct_guesses: number;
  team_id: TeamId | null;
}

interface RoomWordRow extends Record<string, SqlStorageValue> {
  id: number;
  word: string;
  normalized: string;
  created_at: number;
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

function parseStringArray(raw: string): string[] {
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? data.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function parseNumberArray(raw: string): number[] {
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data)
      ? data.filter((item): item is number => typeof item === "number" && Number.isInteger(item))
      : [];
  } catch {
    return [];
  }
}

function parseOptions(raw: string): WordOption[] {
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.flatMap((item): WordOption[] => {
      if (typeof item !== "object" || item === null) return [];
      const record = item as Record<string, unknown>;
      if (
        typeof record.id !== "string" ||
        typeof record.label !== "string" ||
        typeof record.word !== "string" ||
        typeof record.category !== "string"
      ) {
        return [];
      }
      return [
        {
          id: record.id,
          label: record.label,
          word: record.word,
          category: record.category,
        },
      ];
    });
  } catch {
    return [];
  }
}

function parseRoundResult(raw: string | null): RoundResultView | null {
  if (raw === null) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const record = data as Record<string, unknown>;
    if (
      typeof record.word !== "string" ||
      !Array.isArray(record.correctPlayerIds) ||
      typeof record.drawerPoints !== "number" ||
      !Array.isArray(record.scores)
    ) {
      return null;
    }
    return data as RoundResultView;
  } catch {
    return null;
  }
}

/**
 * Durable Object por sala. Autoridad del lobby, del lienzo y de la partida
 * individual: miembros, presencia, anfitrión, capacidad, turnos, palabra
 * secreta, temporizador, respuestas y puntuación.
 */
export class GameRoom extends DurableObject<Env> {
  private messageWindows = new Map<string, { count: number; resetAt: number }>();
  private drawWindows = new Map<string, { count: number; resetAt: number }>();
  // Sockets cuyo cierre ya se está procesando. `getWebSockets()` puede
  // seguir devolviéndolos dentro del handler de cierre, y no deben contar
  // como presencia en los snapshots que se difunden en ese momento.
  private closingSockets = new WeakSet<WebSocket>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE),
    );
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
           last_seen_at INTEGER NOT NULL,
           team_id TEXT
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
        `CREATE TABLE IF NOT EXISTS game (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           phase TEXT NOT NULL,
           mode TEXT NOT NULL DEFAULT 'individual',
           round INTEGER NOT NULL,
           total_turns INTEGER NOT NULL,
           rounds INTEGER NOT NULL,
           turn INTEGER NOT NULL,
           turn_seconds INTEGER NOT NULL,
           categories_json TEXT NOT NULL DEFAULT '[]',
           difficulty TEXT NOT NULL DEFAULT 'any',
           custom_word_mode TEXT NOT NULL DEFAULT 'off',
           drawer_id TEXT NOT NULL,
           word TEXT NOT NULL,
           category TEXT NOT NULL,
           options_json TEXT NOT NULL,
           phase_ends_at INTEGER,
           revealed_json TEXT NOT NULL,
           correct_json TEXT NOT NULL,
           round_result_json TEXT,
           winner_ids_json TEXT NOT NULL,
           used_words_json TEXT NOT NULL DEFAULT '[]',
           started_at INTEGER NOT NULL
         )`,
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS game_players (
           player_id TEXT PRIMARY KEY,
           position INTEGER NOT NULL,
           points INTEGER NOT NULL DEFAULT 0,
           correct_guesses INTEGER NOT NULL DEFAULT 0,
           team_id TEXT
         )`,
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS room_words (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           word TEXT NOT NULL,
           normalized TEXT NOT NULL UNIQUE,
           created_at INTEGER NOT NULL
         )`,
      );
      // Los Durable Objects creados antes de la Fase 4 conservan sus
      // tablas; se añaden las columnas nuevas sin perder estado.
      this.ensureColumn("members", "team_id", "TEXT");
      this.ensureColumn("game", "mode", "TEXT NOT NULL DEFAULT 'individual'");
      this.ensureColumn("game", "categories_json", "TEXT NOT NULL DEFAULT '[]'");
      this.ensureColumn("game", "difficulty", "TEXT NOT NULL DEFAULT 'any'");
      this.ensureColumn("game", "custom_word_mode", "TEXT NOT NULL DEFAULT 'off'");
      this.ensureColumn("game", "used_words_json", "TEXT NOT NULL DEFAULT '[]'");
      this.ensureColumn("game_players", "team_id", "TEXT");
      // Puntos otorgados por acierto en el turno actual. El promedio del
      // dibujante se calcula con esta tabla y no con el orden global.
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS turn_guesses (
           player_id TEXT PRIMARY KEY,
           points INTEGER NOT NULL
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
      case "HOST_START_MATCH":
        await this.startMatch(playerId, parsed.message.settings, parsed.message.requestId);
        return;
      case "HOST_SET_TEAM":
        await this.setTeam(
          playerId,
          parsed.message.targetPlayerId,
          parsed.message.teamId,
          parsed.message.requestId,
        );
        return;
      case "HOST_AUTO_ASSIGN_TEAMS":
        await this.autoAssignTeams(playerId, parsed.message.requestId);
        return;
      case "CUSTOM_WORDS_ADD":
        await this.addCustomWords(playerId, parsed.message.words, parsed.message.requestId);
        return;
      case "CUSTOM_WORDS_REMOVE":
        await this.removeCustomWord(playerId, parsed.message.wordId, parsed.message.requestId);
        return;
      case "WORD_SELECT":
        await this.selectWord(playerId, parsed.message.wordOptionId, parsed.message.requestId);
        return;
      case "CHAT_MESSAGE":
        await this.handleChat(playerId, parsed.message.text);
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
    // Varias transiciones pueden vencer a la vez si el DO estuvo inactivo.
    for (let guard = 0; guard < 8; guard += 1) {
      const lobby = this.readLobby();
      if (lobby === null) return;

      const now = Date.now();

      if (lobby.host_grace_until !== null && lobby.host_grace_until <= now) {
        await this.resolveHostTransfer(lobby, now);
      }

      const game = this.readGame();
      if (game !== null) {
        if (game.phase === "DRAWING") this.maybeRevealHints(now);

        const refreshed = this.readGame();
        if (
          refreshed !== null &&
          refreshed.phase_ends_at !== null &&
          refreshed.phase_ends_at <= now
        ) {
          if (this.advanceGame(now)) continue;
        }
      }

      const current = this.readLobby();
      if (
        current !== null &&
        current.expires_at !== null &&
        current.expires_at <= now &&
        this.ctx.getWebSockets().length === 0
      ) {
        await this.closeRoom();
        return;
      }

      break;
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
    // Un DO nuevo no debería tener partida ni lienzo, pero se limpian por
    // si se reutiliza el identificador tras un cierre.
    this.ctx.storage.sql.exec("DELETE FROM game");
    this.ctx.storage.sql.exec("DELETE FROM game_players");
    this.ctx.storage.sql.exec("DELETE FROM room_words");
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
    const game = this.readGame();

    return json({
      exists: true,
      status: lobby.status,
      phase: game?.phase ?? null,
      playerCount: members.length,
      connectedCount: connectedPlayerIds(this.socketPresence()).size,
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

    if (lobby.status === "CLOSED") {
      return this.rejectUpgrade(ROOM_CLOSE_CODES.closed, "La sala ya está cerrada.");
    }

    const before = this.readMembers();
    const alreadyMember = before.some((member) => member.player_id === playerId);

    if (!alreadyMember) {
      // Durante la partida solo pueden reconectarse los participantes.
      if (lobby.status !== "WAITING") {
        return this.rejectUpgrade(
          ROOM_CLOSE_CODES.inProgress,
          "La partida ya ha comenzado; solo pueden reconectarse sus participantes.",
        );
      }
      if (before.length >= lobby.capacity) {
        return this.rejectUpgrade(
          ROOM_CLOSE_CODES.full,
          "La sala ha alcanzado el máximo de jugadores.",
        );
      }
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
          player: this.toView(me, updated, connectedPlayerIds(this.socketPresence())),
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

  // --- Acciones de lobby --------------------------------------------------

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

    if (lobby.status !== "WAITING") {
      const ws = this.socketFor(requesterId);
      if (ws !== null) {
        this.sendError(
          ws,
          "BAD_STATE",
          "No se puede expulsar jugadores durante la partida.",
          requestId,
        );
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
    this.ctx.storage.sql.exec("DELETE FROM game_players WHERE player_id = ?", targetPlayerId);
    this.touchLobby();

    for (const socket of this.socketsOf(targetPlayerId)) {
      this.closingSockets.add(socket);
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

    const game = this.readGame();
    const matchActive = game !== null && game.phase !== "MATCH_RESULTS";

    if (matchActive) {
      // Abandonar a mitad de partida rompería el orden de turnos. Se
      // conserva al jugador para que pueda reconectarse y el turno se
      // cierra por tiempo si no vuelve.
      this.ctx.storage.sql.exec(
        "UPDATE members SET connected = 0, last_seen_at = ? WHERE player_id = ?",
        Date.now(),
        playerId,
      );
      for (const socket of this.socketsOf(playerId)) {
        this.closingSockets.add(socket);
        this.closeQuietly(socket, 1000, "Salida durante la partida");
      }
      this.broadcast({
        type: "PLAYER_LEFT",
        version: ROOM_PROTOCOL_VERSION,
        playerId,
        reason,
        players: this.toViews(this.readMembers(), lobby),
      });
      // Si quien se va era el último adivinador pendiente, el turno puede
      // cerrarse ya en lugar de esperar al temporizador.
      if (game === null || !this.finishTurnIfAllGuessersCorrect(game)) {
        this.broadcastSnapshots();
      }
      await this.scheduleNextAlarm();
      return;
    }

    this.ctx.storage.sql.exec("DELETE FROM members WHERE player_id = ?", playerId);
    this.ctx.storage.sql.exec("DELETE FROM game_players WHERE player_id = ?", playerId);
    this.touchLobby();

    for (const socket of this.socketsOf(playerId)) {
      this.closingSockets.add(socket);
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

  // --- Acciones de partida ------------------------------------------------

  private async startMatch(
    playerId: string,
    settings: GameSettings,
    requestId?: string,
  ): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const ws = this.socketFor(playerId);
    if (lobby.host_player_id !== playerId) {
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el anfitrión puede iniciar la partida.", requestId);
      }
      return;
    }

    if (lobby.status !== "WAITING" && lobby.status !== "MATCH_RESULTS") {
      if (ws !== null) {
        this.sendError(ws, "BAD_STATE", "La partida ya está en curso.", requestId);
      }
      return;
    }

    // Solo participan los jugadores conectados en el momento de iniciar.
    const connected = connectedPlayerIds(this.socketPresence());
    const participants = this.readMembers()
      .filter((member) => connected.has(member.player_id))
      .sort((a, b) => a.joined_at - b.joined_at);

    if (participants.length < 2) {
      if (ws !== null) {
        this.sendError(
          ws,
          "NOT_ENOUGH_PLAYERS",
          "Se necesitan al menos dos jugadores conectados para jugar.",
          requestId,
        );
      }
      return;
    }

    const now = Date.now();
    const teamByPlayer = this.resolveTeams(participants, settings.mode);
    if (teamByPlayer === null) {
      if (ws !== null) {
        this.sendError(
          ws,
          "TEAMS_REQUIRED",
          "Cada equipo necesita al menos un jugador conectado para iniciar.",
          requestId,
        );
      }
      return;
    }

    const orderedParticipants =
      settings.mode === "teams"
        ? interleaveTeams(participants, (member) => teamByPlayer[member.player_id] ?? null)
        : participants;

    const customWords = this.readRoomWords().map((row) => row.word);
    const pool = buildWordPool(WORD_BANK, customWords, settings);
    const options = pickWordOptions(pool, WORD_OPTIONS_COUNT);
    const firstDrawer = orderedParticipants[0];
    if (options.length === 0 || firstDrawer === undefined) {
      if (ws !== null) {
        this.sendError(
          ws,
          "WORD_POOL_TOO_SMALL",
          "No hay suficientes palabras con los filtros elegidos. Añade palabras o amplía categorías y dificultad.",
          requestId,
        );
      }
      return;
    }

    const totalTurns = settings.rounds * orderedParticipants.length;

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM game");
      this.ctx.storage.sql.exec("DELETE FROM game_players");
      this.ctx.storage.sql.exec("DELETE FROM turn_guesses");

      for (const [position, participant] of orderedParticipants.entries()) {
        const teamId = settings.mode === "teams" ? (teamByPlayer[participant.player_id] ?? null) : null;
        this.ctx.storage.sql.exec(
          `INSERT INTO game_players (player_id, position, points, correct_guesses, team_id)
           VALUES (?, ?, 0, 0, ?)`,
          participant.player_id,
          position,
          teamId,
        );
        this.ctx.storage.sql.exec(
          "UPDATE members SET team_id = ? WHERE player_id = ?",
          teamId,
          participant.player_id,
        );
      }

      this.ctx.storage.sql.exec(
        `INSERT INTO game
           (id, phase, mode, round, total_turns, rounds, turn, turn_seconds, categories_json,
            difficulty, custom_word_mode, drawer_id, word, category, options_json, phase_ends_at,
            revealed_json, correct_json, round_result_json, winner_ids_json, used_words_json,
            started_at)
         VALUES (1, 'WORD_SELECTION', ?, 1, ?, ?, 0, ?, ?, ?, ?, ?, '', '', ?, ?, '[]', '[]',
                 NULL, '[]', '[]', ?)`,
        settings.mode,
        totalTurns,
        settings.rounds,
        settings.turnSeconds,
        JSON.stringify(settings.categories),
        settings.difficulty,
        settings.customWordMode,
        firstDrawer.player_id,
        JSON.stringify(options),
        now + WORD_SELECTION_MS,
        now,
      );
      this.ctx.storage.sql.exec("UPDATE lobby SET status = 'WORD_SELECTION' WHERE id = 1");
    });

    this.resetCanvasAndBroadcast();
    this.broadcastSnapshots();
    this.broadcastSystemChat("La partida ha comenzado.");
    await this.scheduleNextAlarm();
  }

  /** Equipos solo se editan antes de empezar o para preparar una revancha. */
  private canEditSetup(status: RoomStatus): boolean {
    return status === "WAITING" || status === "MATCH_RESULTS";
  }

  private async setTeam(
    requesterId: string,
    targetPlayerId: string,
    teamId: TeamId | null,
    requestId?: string,
  ): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const ws = this.socketFor(requesterId);
    if (lobby.host_player_id !== requesterId) {
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el anfitrión asigna equipos.", requestId);
      }
      return;
    }
    if (!this.canEditSetup(lobby.status)) {
      if (ws !== null) {
        this.sendError(ws, "BAD_STATE", "No se pueden cambiar equipos durante la partida.", requestId);
      }
      return;
    }

    const target = this.readMembers().find((member) => member.player_id === targetPlayerId);
    if (target === undefined) {
      if (ws !== null) {
        this.sendError(ws, "PLAYER_NOT_FOUND", "Ese jugador ya no está en la sala.", requestId);
      }
      return;
    }

    this.ctx.storage.sql.exec(
      "UPDATE members SET team_id = ? WHERE player_id = ?",
      teamId,
      targetPlayerId,
    );
    this.broadcastSnapshots();
  }

  private async autoAssignTeams(requesterId: string, requestId?: string): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const ws = this.socketFor(requesterId);
    if (lobby.host_player_id !== requesterId) {
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el anfitrión asigna equipos.", requestId);
      }
      return;
    }
    if (!this.canEditSetup(lobby.status)) {
      if (ws !== null) {
        this.sendError(ws, "BAD_STATE", "No se pueden cambiar equipos durante la partida.", requestId);
      }
      return;
    }

    const members = this.readMembers();
    const connected = connectedPlayerIds(this.socketPresence());
    const assignment = assignTeamsBalanced(
      members
        .filter((member) => connected.has(member.player_id))
        .map((member) => member.player_id),
    );

    this.ctx.storage.transactionSync(() => {
      for (const member of members) {
        const teamId = assignment[member.player_id] ?? null;
        this.ctx.storage.sql.exec(
          "UPDATE members SET team_id = ? WHERE player_id = ?",
          teamId,
          member.player_id,
        );
      }
    });

    this.broadcastSnapshots();
  }

  /**
   * Reparte los participantes conectados conservando los equipos manuales
   * y completa los huecos en el equipo con menos jugadores. Devuelve null
   * si un equipo quedaría vacío.
   */
  private resolveTeams(
    participants: readonly MemberRow[],
    mode: GameMode,
  ): Record<string, TeamId> | null {
    const assignment: Record<string, TeamId> = {};
    if (mode !== "teams") return assignment;

    const counts: Record<TeamId, number> = { A: 0, B: 0 };
    for (const participant of participants) {
      if (participant.team_id === "A" || participant.team_id === "B") {
        assignment[participant.player_id] = participant.team_id;
        counts[participant.team_id] += 1;
      }
    }

    for (const participant of participants) {
      if (assignment[participant.player_id] !== undefined) continue;
      const teamId: TeamId = counts.A <= counts.B ? "A" : "B";
      assignment[participant.player_id] = teamId;
      counts[teamId] += 1;
    }

    if (counts.A === 0 || counts.B === 0) return null;
    return assignment;
  }

  private async addCustomWords(
    requesterId: string,
    words: readonly string[],
    requestId?: string,
  ): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const ws = this.socketFor(requesterId);
    if (lobby.host_player_id !== requesterId) {
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el anfitrión edita las palabras de la sala.", requestId);
      }
      return;
    }
    if (!this.canEditSetup(lobby.status)) {
      if (ws !== null) {
        this.sendError(ws, "BAD_STATE", "No se editan palabras durante la partida.", requestId);
      }
      return;
    }

    const existing = this.readRoomWords();
    if (existing.length + words.length > CUSTOM_WORDS_MAX) {
      if (ws !== null) {
        this.sendError(
          ws,
          "WORD_LIMIT_REACHED",
          `La sala admite como máximo ${CUSTOM_WORDS_MAX} palabras personalizadas.`,
          requestId,
        );
      }
      return;
    }

    const seen = new Set(existing.map((row) => row.normalized));
    const batch: string[] = [];
    for (const raw of words) {
      const word = parseCustomWord(raw);
      if (word === null) {
        if (ws !== null) this.sendError(ws, "BAD_MESSAGE", "Hay una palabra no válida.", requestId);
        return;
      }
      const key = normalizeGuess(word);
      if (seen.has(key)) {
        if (ws !== null) {
          this.sendError(
            ws,
            "DUPLICATE_WORD",
            "La lista contiene palabras duplicadas o ya añadidas.",
            requestId,
          );
        }
        return;
      }
      seen.add(key);
      batch.push(word);
    }

    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      for (const word of batch) {
        this.ctx.storage.sql.exec(
          "INSERT INTO room_words (word, normalized, created_at) VALUES (?, ?, ?)",
          word,
          normalizeGuess(word),
          now,
        );
      }
    });

    this.touchLobby();
    this.broadcastSnapshots();
  }

  private async removeCustomWord(
    requesterId: string,
    wordId: number,
    requestId?: string,
  ): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const ws = this.socketFor(requesterId);
    if (lobby.host_player_id !== requesterId) {
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el anfitrión edita las palabras de la sala.", requestId);
      }
      return;
    }
    if (!this.canEditSetup(lobby.status)) {
      if (ws !== null) {
        this.sendError(ws, "BAD_STATE", "No se editan palabras durante la partida.", requestId);
      }
      return;
    }

    const word = this.readRoomWords().find((row) => row.id === wordId);
    if (word === undefined) {
      if (ws !== null) {
        this.sendError(ws, "NOT_FOUND", "Esa palabra ya no está en la sala.", requestId);
      }
      return;
    }

    this.ctx.storage.sql.exec("DELETE FROM room_words WHERE id = ?", wordId);
    this.touchLobby();
    this.broadcastSnapshots();
  }

  private async selectWord(
    playerId: string,
    wordOptionId: string,
    requestId?: string,
  ): Promise<void> {
    const game = this.readGame();
    const ws = this.socketFor(playerId);

    if (game === null) {
      if (ws !== null) this.sendError(ws, "BAD_STATE", "No hay una partida activa.", requestId);
      return;
    }

    if (game.phase !== "WORD_SELECTION") {
      if (ws !== null) {
        this.sendError(ws, "BAD_STATE", "No es el momento de elegir palabra.", requestId);
      }
      return;
    }

    if (game.drawer_id !== playerId) {
      if (ws !== null) {
        this.sendError(ws, "FORBIDDEN", "Solo el dibujante elige la palabra.", requestId);
      }
      return;
    }

    const option = parseOptions(game.options_json).find((item) => item.id === wordOptionId);
    if (option === undefined) {
      if (ws !== null) this.sendError(ws, "BAD_MESSAGE", "Esa opción no está disponible.", requestId);
      return;
    }

    this.beginDrawing(option, Date.now());
    await this.scheduleNextAlarm();
  }

  private async handleChat(playerId: string, text: string): Promise<void> {
    const lobby = this.readLobby();
    if (lobby === null) return;

    const member = this.readMembers().find((row) => row.player_id === playerId);
    if (member === undefined) return;

    const game = this.readGame();
    if (game !== null && game.phase === "DRAWING" && game.drawer_id !== playerId) {
      this.handleGuess(playerId, member, game, text);
      await this.scheduleNextAlarm();
      return;
    }

    this.broadcastChat({
      id: crypto.randomUUID(),
      playerId,
      displayName: member.display_name,
      text: text.slice(0, CHAT_MAX_LENGTH),
      kind: "chat",
      at: Date.now(),
    });
  }

  private handleGuess(
    playerId: string,
    member: MemberRow,
    game: GameRow,
    text: string,
  ): void {
    const gamePlayers = this.readGamePlayers();
    const gamePlayer = gamePlayers.find((row) => row.player_id === playerId);
    const correct = parseStringArray(game.correct_json);

    // Los espectadores y quienes ya acertaron solo pueden chatear.
    if (gamePlayer === undefined || correct.includes(playerId)) {
      this.broadcastChat({
        id: crypto.randomUUID(),
        playerId,
        displayName: member.display_name,
        text: text.slice(0, CHAT_MAX_LENGTH),
        kind: "chat",
        at: Date.now(),
      });
      return;
    }

    if (normalizeGuess(text) !== normalizeGuess(game.word)) {
      this.broadcastChat({
        id: crypto.randomUUID(),
        playerId,
        displayName: member.display_name,
        text: text.slice(0, CHAT_MAX_LENGTH),
        kind: "guess",
        at: Date.now(),
      });
      return;
    }

    // Acierto: el servidor calcula el orden y los puntos. Una sola vez
    // por jugador y turno, porque `correct` se actualiza de forma atómica.
    const order = correct.length;
    const remainingMs = Math.max(0, (game.phase_ends_at ?? Date.now()) - Date.now());
    const points = scoreForGuess(order, remainingMs, game.turn_seconds);

    this.ctx.storage.transactionSync(() => {
      const current = this.readGame();
      if (current === null || current.phase !== "DRAWING") return;
      const currentCorrect = parseStringArray(current.correct_json);
      if (currentCorrect.includes(playerId)) return;

      currentCorrect.push(playerId);
      this.ctx.storage.sql.exec(
        "UPDATE game SET correct_json = ? WHERE id = 1",
        JSON.stringify(currentCorrect),
      );
      this.ctx.storage.sql.exec(
        `UPDATE game_players
         SET points = points + ?, correct_guesses = correct_guesses + 1
         WHERE player_id = ?`,
        points,
        playerId,
      );
      // Guarda el cálculo del servidor para la puntuación del dibujante.
      this.ctx.storage.sql.exec(
        `INSERT INTO turn_guesses (player_id, points) VALUES (?, ?)
         ON CONFLICT(player_id) DO UPDATE SET points = excluded.points`,
        playerId,
        points,
      );
    });

    this.broadcastChat({
      id: crypto.randomUUID(),
      playerId,
      displayName: member.display_name,
      text: `${member.display_name} ha acertado la palabra y suma ${points} puntos.`,
      kind: "correct",
      at: Date.now(),
    });

    const updated = this.readGame();
    if (updated === null) return;

    if (!this.finishTurnIfAllGuessersCorrect(updated)) {
      this.broadcastSnapshots();
    }
  }

  /**
   * Cierra el turno en cuanto todos los adivinadores conectados aciertan.
   * Los desconectados no pueden responder, así que no deben bloquear el
   * cierre anticipado. Devuelve `true` si el turno terminó.
   */
  private finishTurnIfAllGuessersCorrect(game: GameRow): boolean {
    if (game.phase !== "DRAWING") return false;
    const connected = connectedPlayerIds(this.socketPresence());
    const guesserIds = this.readGamePlayers()
      .map((row) => row.player_id)
      .filter((playerId) => playerId !== game.drawer_id && connected.has(playerId));
    if (!allGuessersCorrect(parseStringArray(game.correct_json), guesserIds)) {
      return false;
    }
    this.finishTurn(Date.now());
    return true;
  }

  private beginDrawing(option: WordOption, now: number): void {
    const game = this.readGame();
    if (game === null) return;

    const usedWords = parseStringArray(game.used_words_json);
    const usedKey = normalizeGuess(option.word);
    if (!usedWords.includes(usedKey)) usedWords.push(usedKey);

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE game
         SET phase = 'DRAWING', word = ?, category = ?, phase_ends_at = ?,
             revealed_json = '[]', correct_json = '[]', round_result_json = NULL,
             used_words_json = ?
         WHERE id = 1`,
        option.word,
        option.category,
        now + game.turn_seconds * 1000,
        JSON.stringify(usedWords),
      );
      this.ctx.storage.sql.exec("DELETE FROM turn_guesses");
      this.ctx.storage.sql.exec("UPDATE lobby SET status = 'DRAWING' WHERE id = 1");
    });

    this.resetCanvasAndBroadcast();
    this.broadcastSnapshots();
    this.broadcastSystemChat(
      `Turno de ${this.displayNameOf(game.drawer_id)}. ¡A dibujar!`,
    );
  }

  private finishTurn(now: number): void {
    const game = this.readGame();
    if (game === null || game.phase !== "DRAWING") return;

    const members = this.readMembers();
    const correct = parseStringArray(game.correct_json);
    const turnGuessPoints = this.readTurnGuessPoints();
    const drawerPoints = scoreForDrawer(turnGuessPoints);
    const connected = connectedPlayerIds(this.socketPresence());

    const result = this.ctx.storage.transactionSync((): RoundResultView => {
      if (drawerPoints > 0) {
        this.ctx.storage.sql.exec(
          "UPDATE game_players SET points = points + ? WHERE player_id = ?",
          drawerPoints,
          game.drawer_id,
        );
      }

      const scores = this.toGameScores(this.readGamePlayers(), members, connected);
      const roundResult: RoundResultView = {
        word: game.word,
        correctPlayerIds: correct,
        drawerPoints,
        scores,
      };

      this.ctx.storage.sql.exec(
        `UPDATE game
         SET phase = 'ROUND_RESULTS', phase_ends_at = ?, round_result_json = ?
         WHERE id = 1`,
        now + ROUND_RESULTS_MS,
        JSON.stringify(roundResult),
      );
      this.ctx.storage.sql.exec("DELETE FROM turn_guesses");
      this.ctx.storage.sql.exec("UPDATE lobby SET status = 'ROUND_RESULTS' WHERE id = 1");
      return roundResult;
    });

    this.broadcastChat({
      id: crypto.randomUUID(),
      playerId: null,
      displayName: null,
      text: `La palabra era «${result.word}».`,
      kind: "system",
      at: now,
    });
    this.broadcastSnapshots();
  }

  private beginNextTurn(now: number): void {
    const game = this.readGame();
    if (game === null) return;

    const players = this.readGamePlayers();
    const nextTurn = game.turn + 1;
    if (players.length === 0 || nextTurn >= game.total_turns) {
      this.finishMatch(now);
      return;
    }

    const drawer = players[turnDrawerIndex(nextTurn, players.length)];
    const fullPool = this.wordPoolForGame(game);
    const used = new Set(parseStringArray(game.used_words_json));
    let available = unusedWordEntries(fullPool, used);
    let recycled = false;

    if (available.length === 0 && fullPool.length > 0) {
      // El pool filtrado se agotó antes de completar los turnos. Se
      // recicla para no cortar la partida y se avisa en el chat; mientras
      // queden palabras nuevas, nunca se repite una ya dibujada.
      used.clear();
      available = fullPool;
      recycled = true;
    }

    const options = pickWordOptions(
      available,
      Math.min(WORD_OPTIONS_COUNT, available.length),
    );
    if (drawer === undefined || options.length === 0) {
      this.finishMatch(now);
      return;
    }

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE game
         SET phase = 'WORD_SELECTION', round = ?, turn = ?, drawer_id = ?, word = '',
             category = '', options_json = ?, phase_ends_at = ?, revealed_json = '[]',
             correct_json = '[]', round_result_json = NULL, used_words_json = ?
         WHERE id = 1`,
        roundForTurn(nextTurn, players.length),
        nextTurn,
        drawer.player_id,
        JSON.stringify(options),
        now + WORD_SELECTION_MS,
        recycled ? "[]" : JSON.stringify([...used]),
      );
      this.ctx.storage.sql.exec("UPDATE lobby SET status = 'WORD_SELECTION' WHERE id = 1");
    });

    this.resetCanvasAndBroadcast();
    this.broadcastSnapshots();
    if (recycled) {
      this.broadcastSystemChat("Se agotaron las palabras nuevas; se reutilizan las anteriores.");
    }
    this.broadcastSystemChat(
      `Turno de ${this.displayNameOf(drawer.player_id)}. Elige una palabra.`,
    );
  }

  private finishMatch(now: number): void {
    const game = this.readGame();
    if (game === null) return;

    const players = this.readGamePlayers();
    const winnerIds = matchWinners(
      players.map((player) => ({
        playerId: player.player_id,
        points: player.points,
        correctGuesses: player.correct_guesses,
      })),
    );

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE game
         SET phase = 'MATCH_RESULTS', phase_ends_at = NULL, winner_ids_json = ?
         WHERE id = 1`,
        JSON.stringify(winnerIds),
      );
      this.ctx.storage.sql.exec("UPDATE lobby SET status = 'MATCH_RESULTS' WHERE id = 1");
    });

    this.broadcastSystemChat("La partida ha terminado.");
    this.broadcastSnapshots();
    void now;
  }

  /** Avanza una fase vencida. Devuelve `true` si hubo transición. */
  private advanceGame(now: number): boolean {
    const game = this.readGame();
    if (game === null) return false;

    switch (game.phase) {
      case "WORD_SELECTION": {
        const option = parseOptions(game.options_json)[0];
        if (option === undefined) {
          this.finishMatch(now);
        } else {
          this.beginDrawing(option, now);
        }
        return true;
      }
      case "DRAWING":
        this.finishTurn(now);
        return true;
      case "ROUND_RESULTS":
        if (game.turn + 1 >= game.total_turns) {
          this.finishMatch(now);
        } else {
          this.beginNextTurn(now);
        }
        return true;
      case "MATCH_RESULTS":
        return false;
    }
  }

  private maybeRevealHints(now: number): void {
    const game = this.readGame();
    if (
      game === null ||
      game.phase !== "DRAWING" ||
      game.phase_ends_at === null ||
      game.word.length === 0
    ) {
      return;
    }

    const duration = game.turn_seconds * 1000;
    const startedAt = game.phase_ends_at - duration;
    const elapsed = (now - startedAt) / duration;
    const revealed = parseNumberArray(game.revealed_json);
    const next = hintsForElapsed(game.word, revealed, elapsed);

    if (next.length === revealed.length) return;

    this.ctx.storage.sql.exec(
      "UPDATE game SET revealed_json = ? WHERE id = 1",
      JSON.stringify(next),
    );
    this.broadcastSnapshots();
  }

  // --- Dibujo -------------------------------------------------------------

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

    const sequence = this.resetCanvas();
    this.broadcast({ type: "CANVAS_CLEARED", version: ROOM_PROTOCOL_VERSION, sequence });
  }

  /**
   * Durante `WAITING` dibuja el anfitrión (práctica); durante `DRAWING`
   * solo el dibujante del turno. El resto de fases rechaza trazos.
   */
  private authorizeDrawer(
    ws: WebSocket,
    playerId: string,
    requestId?: string,
  ): LobbyRow | null {
    const lobby = this.readLobby();
    if (lobby === null) return null;

    if (lobby.status === "WAITING") {
      if (playerId !== lobby.host_player_id) {
        this.sendError(ws, "FORBIDDEN", "Solo el dibujante puede dibujar.", requestId);
        return null;
      }
      return lobby;
    }

    if (lobby.status === "DRAWING") {
      const game = this.readGame();
      if (game !== null && game.drawer_id === playerId) return lobby;
      this.sendError(ws, "FORBIDDEN", "No puedes dibujar en este turno.", requestId);
      return null;
    }

    this.sendError(ws, "BAD_STATE", "No se puede dibujar ahora.", requestId);
    return null;
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    this.closingSockets.add(ws);
    const playerId = this.attachmentPlayerId(ws);
    if (playerId === null) return;

    const lobby = this.readLobby();
    if (lobby === null) return;

    const member = this.readMembers().find((row) => row.player_id === playerId);
    if (member === undefined) return;

    const now = Date.now();
    // Un mismo jugador puede tener varias pestañas; sigue presente
    // mientras le quede al menos una conexión distinta de la que se cierra.
    const stillConnected = hasOtherConnection(this.socketPresence(), playerId, ws);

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
    // Si el jugador que se va era el último adivinador pendiente, el turno
    // puede cerrarse ya en lugar de esperar al temporizador.
    const game = this.readGame();
    if (game === null || !this.finishTurnIfAllGuessersCorrect(game)) {
      this.broadcastSnapshots();
    }
    await this.scheduleNextAlarm();
  }

  private async resolveHostTransfer(lobby: LobbyRow, now: number): Promise<void> {
    const members = this.readMembers();
    const connected = connectedPlayerIds(this.socketPresence());
    const host = members.find((member) => member.player_id === lobby.host_player_id);

    if (host !== undefined && connected.has(host.player_id)) {
      this.ctx.storage.sql.exec("UPDATE lobby SET host_grace_until = NULL WHERE id = 1");
      return;
    }

    const candidate = members
      .filter(
        (member) =>
          connected.has(member.player_id) &&
          member.player_id !== lobby.host_player_id,
      )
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
    this.ctx.storage.sql.exec("DELETE FROM game");
    this.ctx.storage.sql.exec("DELETE FROM game_players");
    this.ctx.storage.sql.exec("DELETE FROM room_words");
    this.ctx.storage.sql.exec("DELETE FROM canvas_strokes");

    await this.env.DB.prepare("UPDATE rooms SET status = 'closed', closed_at = ? WHERE id = ?")
      .bind(Date.now(), lobby.room_id)
      .run();

    this.broadcast({ type: "ROOM_CLOSED", version: ROOM_PROTOCOL_VERSION, reason: "expired" });

    for (const socket of this.ctx.getWebSockets()) {
      this.closingSockets.add(socket);
      this.closeQuietly(socket, ROOM_CLOSE_CODES.closed, "Sala cerrada");
    }

    await this.ctx.storage.deleteAlarm();
  }

  // --- Persistencia y utilidades -----------------------------------------

  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.ctx.storage.sql
      .exec<{ name: string }>(`PRAGMA table_info(${table})`)
      .toArray();
    if (columns.some((item) => item.name === column)) return;
    this.ctx.storage.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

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
        `SELECT player_id, display_name, avatar_id, joined_at, connected, last_seen_at, team_id
         FROM members ORDER BY joined_at ASC`,
      )
      .toArray();
  }

  private readGame(): GameRow | null {
    const row = this.ctx.storage.sql
      .exec<GameRow>(
        `SELECT id, phase, mode, round, total_turns, rounds, turn, turn_seconds, categories_json,
                difficulty, custom_word_mode, drawer_id, word, category, options_json,
                phase_ends_at, revealed_json, correct_json, round_result_json, winner_ids_json,
                used_words_json, started_at
         FROM game WHERE id = 1`,
      )
      .toArray()[0];
    return row ?? null;
  }

  private readGamePlayers(): GamePlayerRow[] {
    return this.ctx.storage.sql
      .exec<GamePlayerRow>(
        `SELECT player_id, position, points, correct_guesses, team_id
         FROM game_players ORDER BY position ASC`,
      )
      .toArray();
  }

  /** Puntos que el servidor otorgó a cada acierto del turno actual. */
  private readTurnGuessPoints(): number[] {
    return this.ctx.storage.sql
      .exec<{ points: number }>("SELECT points FROM turn_guesses")
      .toArray()
      .map((row) => row.points);
  }

  private readRoomWords(): RoomWordRow[] {
    return this.ctx.storage.sql
      .exec<RoomWordRow>(
        `SELECT id, word, normalized, created_at FROM room_words ORDER BY created_at ASC, id ASC`,
      )
      .toArray();
  }

  private customWordViews(lobby: LobbyRow, playerId: string): RoomCustomWordView[] {
    if (lobby.host_player_id !== playerId || !this.canEditSetup(lobby.status)) return [];
    return this.readRoomWords().map((row) => ({ id: row.id, word: row.word }));
  }

  private settingsFromGame(game: GameRow): GameSettings {
    return {
      rounds: game.rounds,
      turnSeconds: game.turn_seconds,
      mode: game.mode,
      categories: parseStringArray(game.categories_json),
      difficulty: game.difficulty,
      customWordMode: game.custom_word_mode,
    };
  }

  private wordPoolForGame(game: GameRow): ReturnType<typeof buildWordPool> {
    const customWords = this.readRoomWords().map((row) => row.word);
    return buildWordPool(WORD_BANK, customWords, this.settingsFromGame(game));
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

  private resetCanvas(): number {
    return this.ctx.storage.transactionSync(() => {
      const next = this.nextCanvasSequence();
      this.ctx.storage.sql.exec("DELETE FROM canvas_strokes");
      return next;
    });
  }

  private resetCanvasAndBroadcast(): void {
    const sequence = this.resetCanvas();
    this.broadcast({ type: "CANVAS_CLEARED", version: ROOM_PROTOCOL_VERSION, sequence });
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

    const game = this.readGame();
    const drawerId =
      lobby.status === "WAITING"
        ? lobby.host_player_id
        : game !== null && game.phase === "DRAWING"
          ? game.drawer_id
          : null;

    this.send(ws, {
      type: "CANVAS_SNAPSHOT",
      version: ROOM_PROTOCOL_VERSION,
      drawerId,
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
      if (lobby === null || lobby.status === "CLOSED") return "closed" as const;

      const members = this.readMembers();
      const existing = members.find((member) => member.player_id === playerId);
      if (existing === undefined && lobby.status !== "WAITING") return "closed" as const;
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
    if (lobby === null || lobby.status === "CLOSED") {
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

    const game = this.readGame();
    if (game !== null && game.phase_ends_at !== null && game.phase_ends_at > now) {
      deadlines.push(game.phase_ends_at);
    }

    if (
      game !== null &&
      game.phase === "DRAWING" &&
      game.phase_ends_at !== null &&
      game.word.length > 0
    ) {
      const revealed = parseNumberArray(game.revealed_json);
      const letterCount = countWordLetters(game.word);
      for (const deadline of hintDeadlines(
        game.phase_ends_at,
        game.turn_seconds,
        revealed.length,
        letterCount,
      )) {
        if (deadline > now) deadlines.push(deadline);
      }
    }

    if (deadlines.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }

  private toView(
    member: MemberRow,
    lobby: LobbyRow,
    connected: ReadonlySet<string> = connectedPlayerIds(this.socketPresence()),
  ): RoomPlayerView {
    return {
      id: member.player_id,
      displayName: member.display_name,
      avatarId: member.avatar_id,
      isHost: member.player_id === lobby.host_player_id,
      connected: connected.has(member.player_id),
      teamId:
        member.team_id === "A" || member.team_id === "B" ? member.team_id : null,
    };
  }

  private toViews(
    members: MemberRow[],
    lobby: LobbyRow,
    connected: ReadonlySet<string> = connectedPlayerIds(this.socketPresence()),
  ): RoomPlayerView[] {
    return members.map((member) => this.toView(member, lobby, connected));
  }

  private toGameScores(
    gamePlayers: GamePlayerRow[],
    members: MemberRow[],
    connected: ReadonlySet<string>,
  ): GameScoreView[] {
    const byId = new Map(members.map((member) => [member.player_id, member]));
    return gamePlayers.map((player) => {
      const member = byId.get(player.player_id);
      return {
        playerId: player.player_id,
        displayName: member?.display_name ?? "Jugador",
        avatarId: member?.avatar_id ?? DEFAULT_AVATAR_ID,
        points: player.points,
        correctGuesses: player.correct_guesses,
        connected: connected.has(player.player_id),
        teamId: player.team_id === "A" || player.team_id === "B" ? player.team_id : null,
      };
    });
  }

  private toTeamScores(gamePlayers: GamePlayerRow[]): TeamScoreView[] {
    const teams = TEAM_IDS.map((id) => ({
      id,
      name: TEAM_NAMES[id],
      points: 0,
      playerIds: [] as string[],
    }));

    for (const player of gamePlayers) {
      if (player.team_id !== "A" && player.team_id !== "B") continue;
      const team = teams.find((item) => item.id === player.team_id);
      if (team === undefined) continue;
      team.points += player.points;
      team.playerIds.push(player.player_id);
    }

    return teams.filter((team) => team.playerIds.length > 0);
  }

  private winningTeamIds(teams: TeamScoreView[]): TeamId[] {
    const best = teams.reduce((max, team) => Math.max(max, team.points), 0);
    return best > 0 ? teams.filter((team) => team.points === best).map((team) => team.id) : [];
  }

  private displayNameOf(playerId: string): string {
    return this.readMembers().find((member) => member.player_id === playerId)?.display_name ?? "Jugador";
  }

  private gameViewFor(
    game: GameRow,
    gamePlayers: GamePlayerRow[],
    members: MemberRow[],
    playerId: string,
    connected: ReadonlySet<string> = connectedPlayerIds(this.socketPresence()),
  ): GameView {
    const isDrawer = game.drawer_id === playerId;
    const revealed = parseNumberArray(game.revealed_json);
    const correctPlayerIds = parseStringArray(game.correct_json);
    const word = game.word;
    const revealWord =
      isDrawer || game.phase === "ROUND_RESULTS" || game.phase === "MATCH_RESULTS";
    const options: WordOptionView[] = parseOptions(game.options_json).map((option) => ({
      id: option.id,
      label: option.label,
    }));
    const scores = this.toGameScores(gamePlayers, members, connected);
    const teams = game.mode === "teams" ? this.toTeamScores(gamePlayers) : [];

    return {
      phase: game.phase,
      mode: game.mode,
      settings: this.settingsFromGame(game),
      round: game.round,
      totalRounds: game.rounds,
      turn: game.turn,
      totalTurns: game.total_turns,
      turnSeconds: game.turn_seconds,
      drawerId: game.drawer_id,
      phaseEndsAt: game.phase_ends_at,
      wordLength: word.length === 0 ? 0 : countWordLetters(word),
      category: game.phase === "WORD_SELECTION" ? null : game.category || null,
      wordMask: revealWord ? word : word.length === 0 ? "" : buildWordMask(word, revealed),
      revealedPositions: revealed,
      correctPlayerIds,
      scores,
      teams,
      youAreDrawer: isDrawer,
      matchStartedAt: game.started_at,
      word: revealWord ? word : null,
      wordOptions: isDrawer && game.phase === "WORD_SELECTION" ? options : null,
      roundResult:
        game.phase === "ROUND_RESULTS" || game.phase === "MATCH_RESULTS"
          ? parseRoundResult(game.round_result_json)
          : null,
      winnerIds: game.phase === "MATCH_RESULTS" ? parseStringArray(game.winner_ids_json) : [],
      winnerTeamIds:
        game.phase === "MATCH_RESULTS" ? this.winningTeamIds(teams) : [],
    };
  }

  private snapshotMessage(
    lobby: LobbyRow,
    members: MemberRow[],
    game: GameRow | null,
    gamePlayers: GamePlayerRow[],
    playerId: string,
    connected: ReadonlySet<string> = connectedPlayerIds(this.socketPresence()),
  ): RoomServerMessage {
    const drawerId =
      lobby.status === "WAITING"
        ? lobby.host_player_id
        : game !== null && game.phase === "DRAWING"
          ? game.drawer_id
          : null;

    const canDraw =
      lobby.status === "WAITING"
        ? playerId === lobby.host_player_id
        : game !== null && game.phase === "DRAWING" && game.drawer_id === playerId;

    return {
      type: "ROOM_SNAPSHOT",
      version: ROOM_PROTOCOL_VERSION,
      code: lobby.code,
      status: lobby.status,
      capacity: lobby.capacity,
      you: {
        playerId,
        isHost: playerId === lobby.host_player_id,
        canDraw,
      },
      drawerId,
      game: game === null ? null : this.gameViewFor(game, gamePlayers, members, playerId, connected),
      players: this.toViews(members, lobby, connected),
      customWords: this.customWordViews(lobby, playerId),
      serverTime: Date.now(),
    };
  }

  private broadcastSnapshots(): void {
    const lobby = this.readLobby();
    if (lobby === null) return;
    const members = this.readMembers();
    const game = this.readGame();
    const gamePlayers = game === null ? [] : this.readGamePlayers();
    const connected = connectedPlayerIds(this.socketPresence());

    for (const socket of this.ctx.getWebSockets()) {
      const playerId = this.attachmentPlayerId(socket);
      if (playerId === null) continue;
      this.send(
        socket,
        this.snapshotMessage(lobby, members, game, gamePlayers, playerId, connected),
      );
    }
  }

  private broadcastChat(message: ChatEventView): void {
    this.broadcast({ type: "CHAT_EVENT", version: ROOM_PROTOCOL_VERSION, message });
  }

  private broadcastSystemChat(text: string): void {
    this.broadcastChat({
      id: crypto.randomUUID(),
      playerId: null,
      displayName: null,
      text,
      kind: "system" as ChatEventKind,
      at: Date.now(),
    });
  }

  private broadcast(message: RoomServerMessage, except?: WebSocket): void {
    const payload = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      // Los sockets rechazados no tienen attachment; enviarles datos
      // retrasa el cierre del handshake y deja al cliente en CLOSING.
      if (this.attachmentPlayerId(socket) === null) continue;
      if (!this.isOpen(socket)) continue;
      try {
        socket.send(payload);
      } catch {
        // Una conexión cerrada no debe impedir la difusión al resto.
      }
    }
  }

  private send(ws: WebSocket, message: RoomServerMessage): void {
    if (!this.isOpen(ws)) return;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // La conexión pudo cerrarse entre la validación y el envío.
    }
  }

  private isOpen(ws: WebSocket): boolean {
    return ws.readyState === 1;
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
   * socket se acepta para que el runtime pueda transmitir el cierre.
   * Antes del cierre se envía un `ERROR` estable: en algunos runtimes
   * locales el FIN del cierre puede retrasarse, y este mensaje garantiza
   * que el cliente conozca el motivo del rechazo.
   */
  private rejectUpgrade(closeCode: number, message: string): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const errorCode = this.errorCodeForClose(closeCode);
    if (errorCode !== null) {
      try {
        server.send(
          JSON.stringify({
            type: "ERROR",
            version: ROOM_PROTOCOL_VERSION,
            code: errorCode,
            message,
          } satisfies RoomServerMessage),
        );
      } catch {
        // El socket puede no estar listo para enviar; el cierre basta.
      }
    }

    this.closeQuietly(server, closeCode, message);
    return new Response(null, { status: 101, webSocket: client });
  }

  private errorCodeForClose(closeCode: number): RoomErrorCode | null {
    switch (closeCode) {
      case ROOM_CLOSE_CODES.notFound:
        return "ROOM_NOT_FOUND";
      case ROOM_CLOSE_CODES.full:
        return "ROOM_FULL";
      case ROOM_CLOSE_CODES.closed:
        return "ROOM_CLOSED";
      case ROOM_CLOSE_CODES.inProgress:
        return "ROOM_IN_PROGRESS";
      default:
        return null;
    }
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

  /** Foto de sockets vivos; fuente de verdad de la presencia. */
  private socketPresence(): SocketPresence<WebSocket>[] {
    return this.ctx
      .getWebSockets()
      .filter((socket) => !this.closingSockets.has(socket))
      .map((socket) => ({
        socket,
        playerId: this.attachmentPlayerId(socket),
      }));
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
