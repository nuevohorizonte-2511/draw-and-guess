import { useCallback, useEffect, useRef, useState } from "react";

import type { AvatarDefinition } from "../../shared/avatars";
import {
  CANVAS_MAX_STROKES,
  type CanvasStroke,
  type DrawStrokeInput,
} from "../../shared/canvas";
import {
  ROOM_CLOSE_CODES,
  ROOM_PROTOCOL_VERSION,
  type ChatEventView,
  type RoomServerMessage,
} from "../../shared/room-protocol";
import { TEAM_NAMES, type GameSettings, type TeamId } from "../../shared/game";
import { Avatar } from "../components/Avatar";
import { DrawingCanvas } from "../features/canvas/DrawingCanvas";
import { LobbySetup } from "../features/game/GamePanel";
import { PlayScreen } from "../features/game/PlayScreen";
import { ProfileForm } from "../features/profile/ProfileForm";
import { useSession } from "../features/profile/useSession";
import { api, ApiError, shareUrl, type RoomInfo } from "../lib/api";
import { navigate } from "../lib/router";

type SnapshotMessage = Extract<RoomServerMessage, { type: "ROOM_SNAPSHOT" }>;
type ConnectionState = "conectando" | "abierto" | "cerrado";

const CLOSE_MESSAGES: Record<number, string> = {
  [ROOM_CLOSE_CODES.notFound]: "La sala ya no existe.",
  [ROOM_CLOSE_CODES.kicked]: "El anfitrión te ha expulsado de la sala.",
  [ROOM_CLOSE_CODES.full]: "La sala está completa.",
  [ROOM_CLOSE_CODES.closed]: "La sala se ha cerrado.",
  [ROOM_CLOSE_CODES.inProgress]:
    "La partida ya ha comenzado; solo pueden reconectarse sus participantes.",
  [ROOM_CLOSE_CODES.unauthorized]: "Tu sesión no es válida. Vuelve a entrar.",
};

// El latido mantiene viva la conexión a través del borde de Cloudflare y
// detecta sockets medio abiertos (red perdida, suspensión del equipo) que
// nunca disparan `close` en el navegador.
const HEARTBEAT_INTERVAL_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS = 40_000;
const RECONNECT_MAX_ATTEMPTS = 8;
const RECONNECT_BASE_DELAY_MS = 1_000;
const RECONNECT_MAX_DELAY_MS = 10_000;

export function LobbyPage({ code }: { code: string }) {
  const { session, save } = useSession();
  const [avatars, setAvatars] = useState<AvatarDefinition[]>([]);
  const [avatarsError, setAvatarsError] = useState<string | null>(null);
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotMessage | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("conectando");
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [canvasStrokes, setCanvasStrokes] = useState<CanvasStroke[]>([]);
  const [canvasRevision, setCanvasRevision] = useState(0);
  const [messages, setMessages] = useState<ChatEventView[]>([]);
  const [serverOffset, setServerOffset] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);
  const canvasSequenceRef = useRef(-1);
  const canvasSyncAtRef = useRef(0);
  const matchStartedAtRef = useRef<number | null>(null);
  const authenticated = session.status === "authenticated";

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;

    void (async () => {
      try {
        const room = await api.getRoom(code);
        if (!cancelled) setInfo(room);
      } catch (error) {
        if (cancelled) return;
        setInfoError(
          error instanceof ApiError ? error.message : "No se pudo comprobar la sala.",
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authenticated, code]);

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;

    void (async () => {
      try {
        const catalog = await api.getAvatars();
        if (!cancelled) setAvatars(catalog);
      } catch {
        if (!cancelled) {
          setAvatars([]);
          setAvatarsError("No se pudo cargar el catálogo de avatares.");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated || info === null || !info.canJoin) return;

    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${protocol}://${window.location.host}/api/rooms/${encodeURIComponent(code)}/ws`;

    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectAttempts = 0;

    const clearReconnect = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const stopHeartbeat = () => {
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      if (reconnectAttempts >= RECONNECT_MAX_ATTEMPTS) {
        setNotice("No se pudo reconectar. Pulsa «Reconectar» para volver a intentarlo.");
        return;
      }
      reconnectAttempts += 1;
      const delay = Math.min(
        RECONNECT_BASE_DELAY_MS * 2 ** (reconnectAttempts - 1),
        RECONNECT_MAX_DELAY_MS,
      );
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (disposed) return;

      const current = new WebSocket(url);
      socket = current;
      socketRef.current = current;
      canvasSequenceRef.current = -1;
      matchStartedAtRef.current = null;
      setCanvasStrokes([]);
      setConnection("conectando");
      let lastSeenAt = Date.now();

      // Solo el socket vigente puede mutar el estado: el cierre de una
      // conexión anterior (p. ej. al reconectar) no debe borrar la nueva.
      const isCurrent = () => socketRef.current === current;

      const requestCanvas = () => {
        if (current.readyState !== WebSocket.OPEN) return;
        const now = Date.now();
        if (now - canvasSyncAtRef.current < 1000) return;
        canvasSyncAtRef.current = now;
        current.send(
          JSON.stringify({ type: "CANVAS_REQUEST", version: ROOM_PROTOCOL_VERSION }),
        );
      };

      current.addEventListener("open", () => {
        if (!isCurrent()) {
          try {
            current.close();
          } catch {
            // La conexión pudo cerrarse antes de este evento.
          }
          return;
        }
        reconnectAttempts = 0;
        lastSeenAt = Date.now();
        setConnection("abierto");

        stopHeartbeat();
        heartbeatTimer = setInterval(() => {
          if (!isCurrent()) {
            stopHeartbeat();
            return;
          }
          if (current.readyState === WebSocket.OPEN) {
            // Se responde desde el runtime sin despertar al Durable Object.
            current.send("ping");
          }
          if (document.hidden) {
            // En segundo plano los timers se aceleran o throttlean; la
            // falta de respuesta aquí no significa que la conexión murió.
            lastSeenAt = Date.now();
            return;
          }
          if (Date.now() - lastSeenAt > HEARTBEAT_TIMEOUT_MS) {
            // El socket parece vivo pero no responde: forzar el cierre
            // para que el evento `close` programe la reconexión.
            stopHeartbeat();
            try {
              current.close(1001, "Sin respuesta");
            } catch {
              // La conexión ya puede estar cerrada.
            }
            return;
          }
        }, HEARTBEAT_INTERVAL_MS);
      });

      current.addEventListener("message", (event) => {
        if (!isCurrent()) return;
        lastSeenAt = Date.now();
        if (typeof event.data !== "string") return;
        // Respuesta automática del runtime al latido de transporte.
        if (event.data === "pong") return;

        let message: RoomServerMessage;
        try {
          message = JSON.parse(event.data) as RoomServerMessage;
        } catch {
          return;
        }

        switch (message.type) {
          case "ROOM_SNAPSHOT": {
            const startedAt = message.game?.matchStartedAt ?? null;
            if (startedAt !== null && startedAt !== matchStartedAtRef.current) {
              matchStartedAtRef.current = startedAt;
              setMessages([]);
            }
            setServerOffset(message.serverTime - Date.now());
            setSnapshot(message);
            break;
          }
          case "CANVAS_SNAPSHOT":
            canvasSequenceRef.current = message.sequence;
            setCanvasStrokes(message.strokes);
            setCanvasRevision((value) => value + 1);
            break;
          case "DRAW_EVENT": {
            const sequence = message.stroke.sequence;
            if (sequence === canvasSequenceRef.current + 1) {
              canvasSequenceRef.current = sequence;
              setCanvasStrokes((currentStrokes) => {
                const next = [...currentStrokes, message.stroke];
                // Refleja el recorte del servidor para no acumular un
                // historial mayor que el que se recuperaría al reconectar.
                const oldestAllowed = sequence - CANVAS_MAX_STROKES;
                const firstKept = next.findIndex(
                  (stroke) => stroke.sequence > oldestAllowed,
                );
                return firstKept > 0 ? next.slice(firstKept) : next;
              });
            } else if (sequence > canvasSequenceRef.current + 1) {
              requestCanvas();
            }
            break;
          }
          case "CANVAS_CLEARED": {
            const sequence = message.sequence;
            if (sequence === canvasSequenceRef.current + 1) {
              canvasSequenceRef.current = sequence;
              setCanvasStrokes([]);
              setCanvasRevision((value) => value + 1);
            } else if (sequence > canvasSequenceRef.current + 1) {
              requestCanvas();
            }
            break;
          }
          case "CHAT_EVENT":
            setMessages((currentMessages) =>
              [...currentMessages, message.message].slice(-100),
            );
            break;
          case "PLAYER_JOINED":
            setNotice(`${message.player.displayName} se ha unido a la sala.`);
            break;
          case "PLAYER_LEFT":
            setNotice(
              message.reason === "kicked"
                ? "Un jugador ha sido expulsado."
                : "Un jugador ha salido de la sala.",
            );
            break;
          case "HOST_CHANGED":
            setNotice("El rol de anfitrión ha cambiado.");
            break;
          case "ROOM_CLOSED":
            setTerminalError("La sala se ha cerrado por inactividad.");
            break;
          case "ERROR":
            if (message.code === "ROOM_IN_PROGRESS") {
              setTerminalError(message.message);
              try {
                current.close();
              } catch {
                // La conexión ya puede estar cerrada.
              }
            } else {
              setNotice(message.message);
            }
            break;
          case "PONG":
            break;
        }
      });

      current.addEventListener("close", (event) => {
        if (!isCurrent()) return;
        stopHeartbeat();
        socketRef.current = null;
        socket = null;
        setConnection("cerrado");

        const closeMessage = CLOSE_MESSAGES[event.code];
        if (closeMessage !== undefined) {
          setTerminalError(closeMessage);
          return;
        }
        scheduleReconnect();
      });

      current.addEventListener("error", () => {
        if (!isCurrent()) return;
        // El evento `close` llega después y decide si reconectar.
        setConnection("cerrado");
      });
    };

    connect();

    return () => {
      disposed = true;
      clearReconnect();
      stopHeartbeat();
      const active = socket;
      socket = null;
      if (socketRef.current === active) socketRef.current = null;
      try {
        active?.close(1000, "Salida");
      } catch {
        // La conexión ya puede estar cerrada.
      }
    };
  }, [attempt, authenticated, code, info]);

  useEffect(() => {
    document.title = `Sala ${code} · Draw & Guess`;
    return () => {
      document.title = "Draw & Guess";
    };
  }, [code]);

  const copyLink = useCallback(async () => {
    const url = shareUrl(code);
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Enlace copiado al portapapeles.");
    } catch {
      setNotice(`Copia este enlace: ${url}`);
    }
  }, [code]);

  const kickPlayer = useCallback((playerId: string) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "HOST_KICK_PLAYER",
        version: ROOM_PROTOCOL_VERSION,
        targetPlayerId: playerId,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const sendStroke = useCallback((stroke: DrawStrokeInput) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({ type: "DRAW_STROKE", version: ROOM_PROTOCOL_VERSION, stroke }),
    );
  }, []);

  const clearCanvas = useCallback(() => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "DRAW_CLEAR",
        version: ROOM_PROTOCOL_VERSION,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const startMatch = useCallback((settings: GameSettings) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "HOST_START_MATCH",
        version: ROOM_PROTOCOL_VERSION,
        settings,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const selectWord = useCallback((wordOptionId: string) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "WORD_SELECT",
        version: ROOM_PROTOCOL_VERSION,
        wordOptionId,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const setTeam = useCallback((targetPlayerId: string, teamId: TeamId | null) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "HOST_SET_TEAM",
        version: ROOM_PROTOCOL_VERSION,
        targetPlayerId,
        teamId,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const autoAssignTeams = useCallback(() => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "HOST_AUTO_ASSIGN_TEAMS",
        version: ROOM_PROTOCOL_VERSION,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const addCustomWords = useCallback((words: string[]) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "CUSTOM_WORDS_ADD",
        version: ROOM_PROTOCOL_VERSION,
        words,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const removeCustomWord = useCallback((wordId: number) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "CUSTOM_WORDS_REMOVE",
        version: ROOM_PROTOCOL_VERSION,
        wordId,
        requestId: crypto.randomUUID(),
      }),
    );
  }, []);

  const sendChat = useCallback((text: string) => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({ type: "CHAT_MESSAGE", version: ROOM_PROTOCOL_VERSION, text }),
    );
  }, []);

  const leaveRoom = useCallback(() => {
    const socket = socketRef.current;
    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "LEAVE_ROOM", version: ROOM_PROTOCOL_VERSION }));
    }
    socketRef.current = null;
    try {
      socket?.close(1000, "Salir");
    } catch {
      // La conexión ya puede estar cerrada.
    }
    navigate("/");
  }, []);

  if (session.status === "loading") {
    return (
      <main className="page">
        <section className="panel" aria-busy="true">
          <p>Cargando tu perfil…</p>
        </section>
      </main>
    );
  }

  if (session.status === "anonymous") {
    return (
      <main className="page">
        <section className="panel" aria-labelledby="join-profile-title">
          <p className="eyebrow">Sala {code}</p>
          <h1 id="join-profile-title">Elige tu perfil para entrar</h1>
          <p className="hint">
            Necesitas un nombre y un avatar. Se guardan solo en este navegador.
          </p>
          {avatarsError !== null ? (
            <p className="alert alert--error" role="alert">
              {avatarsError}
            </p>
          ) : avatars.length === 0 ? (
            <p>Cargando avatares…</p>
          ) : (
            <ProfileForm avatars={avatars} submitLabel="Entrar en la sala" onSubmit={save} />
          )}
        </section>
      </main>
    );
  }

  const players = snapshot?.players ?? [];
  const isHost = snapshot?.you.isHost ?? false;
  const capacity = snapshot?.capacity ?? info?.capacity ?? 12;
  const canDraw = snapshot?.you.canDraw ?? false;
  const game = snapshot?.game ?? null;
  const youId = snapshot?.you.playerId ?? session.player.id;
  const drawer = players.find((player) => player.id === snapshot?.drawerId) ?? null;

  const inMatch = game !== null;

  return (
    <main className={`page${inMatch ? " page--playing" : ""}`}>
      <div className="topbar">
        <div className="topbar__left">
          <button type="button" className="button--ghost" onClick={() => navigate("/")}>
            ← Inicio
          </button>
          {inMatch && (
            <span className="room-badge" title="Sala privada">
              {code}
            </span>
          )}
          <span className={`status status--${connection}`} aria-live="polite">
            {connection === "abierto"
              ? "En directo"
              : connection === "conectando"
                ? "Conectando…"
                : "Desconectado"}
          </span>
        </div>
        {inMatch && (
          <div className="topbar__actions">
            {connection === "cerrado" && terminalError === null && (
              <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                Reconectar
              </button>
            )}
            <button type="button" className="button--secondary" onClick={leaveRoom}>
              Salir de la sala
            </button>
          </div>
        )}
      </div>

      {notice !== null && (
        <p className="banner banner--info" role="status" aria-live="polite">
          {notice}
        </p>
      )}

      {!inMatch && (
        <section className="panel lobby-head">
          <div>
            <p className="eyebrow">Sala privada</p>
            <h1 className="room-code">{code}</h1>
            <p className="hint">
              {players.length} de {capacity} jugadores
              {isHost ? " · Eres el anfitrión" : ""}
            </p>
          </div>
          <button type="button" onClick={() => void copyLink()}>
            Copiar enlace
          </button>
        </section>
      )}

      {terminalError !== null ? (
        <section className="panel" aria-labelledby="lobby-error-title">
          <h2 id="lobby-error-title">No puedes estar en esta sala</h2>
          <p className="alert alert--error" role="alert">
            {terminalError}
          </p>
          <button type="button" onClick={() => navigate("/")}>
            Volver al inicio
          </button>
        </section>
      ) : infoError !== null ? (
        <section className="panel" aria-labelledby="lobby-missing-title">
          <h2 id="lobby-missing-title">Sala no disponible</h2>
          <p className="alert alert--error" role="alert">
            {infoError}
          </p>
          <button type="button" onClick={() => navigate("/")}>
            Volver al inicio
          </button>
        </section>
      ) : info === null ? (
        <section className="panel" aria-busy="true">
          <p>Comprobando la sala…</p>
        </section>
      ) : !info.canJoin ? (
        <section className="panel" aria-labelledby="lobby-full-title">
          <h2 id="lobby-full-title">No hay sitio</h2>
          <p>
            {info.status !== "WAITING"
              ? "Esta sala ya no admite jugadores."
              : `La sala está completa (${info.playerCount}/${info.capacity}).`}
          </p>
          <button type="button" onClick={() => navigate("/")}>
            Volver al inicio
          </button>
        </section>
      ) : game !== null ? (
        <PlayScreen
          game={game}
          players={players}
          youId={youId}
          isHost={isHost}
          connected={connection === "abierto"}
          messages={messages}
          serverOffset={serverOffset}
          onSelectWord={selectWord}
          onChat={sendChat}
          onStart={() => startMatch(game.settings)}
          canvas={
            <DrawingCanvas
              canDraw={canDraw}
              drawerName={drawer?.displayName ?? null}
              strokes={canvasStrokes}
              revision={canvasRevision}
              hideHelp
              statusText={
                game.phase === "DRAWING"
                  ? canDraw
                    ? "Dibuja la palabra. El resto intenta adivinarla."
                    : `${drawer?.displayName ?? "El dibujante"} está dibujando.`
                  : "El lienzo está en pausa."
              }
              onStroke={sendStroke}
              onClear={clearCanvas}
            />
          }
        />
      ) : (
        <div className="lobby-layout">
          <LobbySetup
            connected={connection === "abierto"}
            players={players}
            isHost={isHost}
            customWords={snapshot?.customWords ?? []}
            onStart={startMatch}
            onSetTeam={setTeam}
            onAutoAssignTeams={autoAssignTeams}
            onAddCustomWords={addCustomWords}
            onRemoveCustomWord={removeCustomWord}
          />

          <div className="lobby-aside">
            <section className="panel" aria-labelledby="canvas-title">
              <div className="canvas-head">
                <div>
                  <h2 id="canvas-title">Lienzo de práctica</h2>
                  <p className="hint">
                    Mientras esperáis, el anfitrión dibuja y el resto observa. Los trazos se
                    sincronizan en tiempo real y se recuperan al reconectar.
                  </p>
                </div>
              </div>
              <div className="canvas-stage canvas-stage--practice">
                <DrawingCanvas
                  canDraw={canDraw}
                  drawerName={drawer?.displayName ?? null}
                  strokes={canvasStrokes}
                  revision={canvasRevision}
                  onStroke={sendStroke}
                  onClear={clearCanvas}
                />
              </div>
            </section>

            <section className="panel" aria-labelledby="players-title">
              <h2 id="players-title">Jugadores</h2>
              {players.length === 0 ? (
                <p className="hint">Conectando con la sala…</p>
              ) : (
                <ul className="player-grid">
                  {players.map((player) => (
                    <li
                      key={player.id}
                      className={`player-card${player.connected ? "" : " player-card--offline"}`}
                    >
                      <Avatar
                        avatarId={player.avatarId}
                        size="md"
                        dimmed={!player.connected}
                      />
                      <div className="player-card__body">
                        <p className="player-card__name">
                          {player.displayName}
                          {player.id === youId ? " (tú)" : ""}
                        </p>
                        <p className="player-card__meta">
                          {player.isHost ? "👑 Anfitrión" : "Jugador"}
                          {player.teamId === null ? "" : ` · ${TEAM_NAMES[player.teamId]}`}
                          {player.connected ? "" : " · desconectado"}
                        </p>
                      </div>
                      {isHost && !player.isHost && (
                        <button
                          type="button"
                          className="button--danger button--small"
                          onClick={() => kickPlayer(player.id)}
                          aria-label={`Expulsar a ${player.displayName}`}
                        >
                          Expulsar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel" aria-labelledby="room-actions-title">
              <h2 id="room-actions-title">Sala</h2>
              <p>
                Comparte el código o el enlace. La partida empezará cuando el anfitrión la inicie.
              </p>
              <div className="actions">
                <button type="button" className="button--secondary" onClick={leaveRoom}>
                  Salir de la sala
                </button>
                {connection === "cerrado" && terminalError === null && (
                  <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                    Reconectar
                  </button>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
