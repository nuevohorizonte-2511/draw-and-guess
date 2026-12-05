import { useCallback, useEffect, useRef, useState } from "react";

import { POC_PROTOCOL_VERSION, type PocServerMessage } from "../../../shared/poc-protocol";

type ConnectionStatus = "desconectado" | "conectando" | "abierto" | "cerrado" | "error";

interface HealthResponse {
  ok: boolean;
  schemaVersion: string | null;
  serverTime: number;
}

interface RoomStateResponse {
  roomId: string;
  instanceId: string;
  clientCount: number;
  counter: number;
  alarmAt: number | null;
  serverTime: number;
}

interface LogEntry {
  id: number;
  at: number;
  text: string;
}

const DEFAULT_ROOM = "poc-demo";
const MAX_LOG_ENTRIES = 60;
const ACCESS_KEY_STORAGE = "dng-poc-key";

/** La clave llega por `?key=` o se recupera de la sesión del navegador. */
function readInitialAccessKey(): string {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("key");
    if (fromUrl !== null && fromUrl.length > 0) {
      window.sessionStorage.setItem(ACCESS_KEY_STORAGE, fromUrl);
      return fromUrl;
    }
    return window.sessionStorage.getItem(ACCESS_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  desconectado: "Desconectado",
  conectando: "Conectando…",
  abierto: "Abierto",
  cerrado: "Cerrado",
  error: "Error",
};

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("es-ES");
}

export function PocPage() {
  const [accessKey, setAccessKey] = useState(readInitialAccessKey);
  const [roomKey, setRoomKey] = useState(DEFAULT_ROOM);
  const [message, setMessage] = useState("hola desde la Fase 0");
  const [status, setStatus] = useState<ConnectionStatus>("desconectado");
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [clientCount, setClientCount] = useState(0);
  const [counter, setCounter] = useState<number | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);

  const socketRef = useRef<WebSocket | null>(null);
  const logIdRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);

  const appendLog = useCallback((text: string) => {
    logIdRef.current += 1;
    const entry: LogEntry = { id: logIdRef.current, at: Date.now(), text };
    setLog((current) => [...current.slice(-(MAX_LOG_ENTRIES - 1)), entry]);
  }, []);

  const handleServerMessage = useCallback(
    (incoming: PocServerMessage) => {
      switch (incoming.type) {
        case "POC_WELCOME":
          setConnectionId(incoming.connectionId);
          setInstanceId(incoming.instanceId);
          setClientCount(incoming.clientCount);
          setCounter(incoming.counter);
          appendLog(
            `Bienvenido. Conexión ${incoming.connectionId.slice(0, 8)}… en la sala ${incoming.roomId.slice(0, 8)}…`,
          );
          break;
        case "POC_PRESENCE":
          setClientCount(incoming.clientCount);
          appendLog(`Presencia: ${incoming.clientCount} cliente(s) conectado(s).`);
          break;
        case "POC_ECHO":
          setInstanceId(incoming.instanceId);
          appendLog(`Eco de ${incoming.fromConnectionId.slice(0, 8)}…: ${incoming.text}`);
          break;
        case "POC_COUNTER":
          setCounter(incoming.value);
          appendLog(`Contador actualizado: ${incoming.value}.`);
          break;
        case "POC_TICK":
          appendLog(`Tick de alarma del Durable Object. Contador: ${incoming.counter}.`);
          break;
        case "POC_ERROR":
          appendLog(`Error ${incoming.code}: ${incoming.message}`);
          break;
      }
    },
    [appendLog],
  );

  useEffect(() => {
    if (accessKey.length === 0) {
      setHealth(null);
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch("/api/poc/health", {
          headers: { "x-poc-key": accessKey },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as HealthResponse;
        if (!cancelled) setHealth(data);
      } catch {
        if (!cancelled) setHealth({ ok: false, schemaVersion: null, serverTime: Date.now() });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accessKey]);

  useEffect(() => {
    return () => {
      socketRef.current?.close(1000, "Desmontando la prueba");
    };
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  const connect = useCallback(() => {
    if (socketRef.current !== null) return;
    if (accessKey.length === 0) {
      appendLog("Falta la clave de acceso al preview.");
      return;
    }

    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const query = new URLSearchParams({ key: accessKey });
    const wsUrl = `${protocol}://${window.location.host}/api/poc/rooms/${encodeURIComponent(
      roomKey,
    )}/ws?${query.toString()}`;

    setStatus("conectando");
    appendLog(`Conectando a ${wsUrl}`);

    const socket = new WebSocket(wsUrl);
    socketRef.current = socket;

    socket.addEventListener("open", () => {
      setStatus("abierto");
      appendLog("WebSocket abierto.");
    });

    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") {
        appendLog("Se recibió un mensaje binario; se ignora en la prueba.");
        return;
      }
      try {
        handleServerMessage(JSON.parse(event.data) as PocServerMessage);
      } catch {
        appendLog("El servidor envió un mensaje que no es JSON.");
      }
    });

    socket.addEventListener("close", () => {
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setStatus("cerrado");
      setConnectionId(null);
      appendLog("WebSocket cerrado.");
    });

    socket.addEventListener("error", () => {
      setStatus("error");
      appendLog("Error de WebSocket.");
    });
  }, [appendLog, handleServerMessage, roomKey, accessKey]);

  const disconnect = useCallback(() => {
    socketRef.current?.close(1000, "Cierre solicitado");
  }, []);

  const sendPing = useCallback(() => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) {
      appendLog("No hay una conexión abierta.");
      return;
    }

    const text = message.trim();
    if (text.length === 0) {
      appendLog("Escribe un mensaje antes de enviar.");
      return;
    }

    socket.send(JSON.stringify({ type: "POC_PING", version: POC_PROTOCOL_VERSION, text }));
    appendLog(`Enviado: ${text}`);
  }, [appendLog, message]);

  const incrementCounter = useCallback(async () => {
    try {
      const response = await fetch(`/api/poc/rooms/${encodeURIComponent(roomKey)}/counter`, {
        method: "POST",
        headers: { "x-poc-key": accessKey },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { value: number };
      setCounter(data.value);
      appendLog(`Contador incrementado a ${data.value}.`);
    } catch (error) {
      appendLog(`No se pudo incrementar el contador: ${String(error)}`);
    }
  }, [appendLog, roomKey, accessKey]);

  const refreshState = useCallback(async () => {
    try {
      const response = await fetch(`/api/poc/rooms/${encodeURIComponent(roomKey)}/state`, {
        headers: { "x-poc-key": accessKey },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as RoomStateResponse;
      setCounter(data.counter);
      setClientCount(data.clientCount);
      setInstanceId(data.instanceId);
      appendLog(
        `Estado del DO: instancia=${data.instanceId.slice(0, 8)}…, contador=${data.counter}, clientes=${
          data.clientCount
        }, alarma=${
          data.alarmAt === null
            ? "sin programar"
            : new Date(data.alarmAt).toLocaleTimeString("es-ES")
        }.`,
      );
    } catch (error) {
      appendLog(`No se pudo leer el estado: ${String(error)}`);
    }
  }, [appendLog, roomKey, accessKey]);

  const isConnected = status === "abierto" || status === "conectando";
  const isBlocked = accessKey.length === 0 || roomKey.trim().length === 0;

  return (
    <main className="page">
      <header className="banner">
        <p className="banner__tag">Fase 0 · Prueba técnica temporal</p>
        <h1>Draw &amp; Guess</h1>
        <p>
          Esta pantalla solo valida React + Vite, Cloudflare Workers, Durable Objects, D1 y
          WebSocket. No es una funcionalidad del juego y se retirará en la Fase 1.
        </p>
      </header>

      <section className="panel" aria-labelledby="health-title">
        <h2 id="health-title">Estado del entorno</h2>
        <dl className="facts">
          <div>
            <dt>D1</dt>
            <dd>
              {health === null
                ? "Comprobando…"
                : health.ok
                  ? `Migración aplicada (schema_version=${health.schemaVersion ?? "desconocida"})`
                  : "Sin respuesta de D1"}
            </dd>
          </div>
          <div>
            <dt>WebSocket</dt>
            <dd aria-live="polite">{STATUS_LABEL[status]}</dd>
          </div>
          <div>
            <dt>Clientes en la sala</dt>
            <dd>{clientCount}</dd>
          </div>
          <div>
            <dt>Contador del DO</dt>
            <dd>{counter === null ? "Sin datos" : counter}</dd>
          </div>
          <div>
            <dt>Conexión</dt>
            <dd>{connectionId === null ? "—" : `${connectionId.slice(0, 8)}…`}</dd>
          </div>
          <div>
            <dt>Instancia del DO</dt>
            <dd>{instanceId === null ? "—" : `${instanceId.slice(0, 8)}…`}</dd>
          </div>
        </dl>
      </section>

      <section className="panel" aria-labelledby="controls-title">
        <h2 id="controls-title">Controles</h2>

        <div className="field">
          <label htmlFor="access-key">Clave de acceso al preview</label>
          <input
            id="access-key"
            type="password"
            value={accessKey}
            onChange={(event) => {
              const value = event.target.value.trim();
              setAccessKey(value);
              window.sessionStorage.setItem(ACCESS_KEY_STORAGE, value);
            }}
            disabled={isConnected}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="hint">
            Temporal: protege la POC mientras siga desplegada. También puedes abrir la página con{" "}
            <code>?key=…</code>.
          </p>
        </div>

        <div className="field">
          <label htmlFor="room-key">Sala</label>
          <input
            id="room-key"
            value={roomKey}
            onChange={(event) => setRoomKey(event.target.value)}
            disabled={isConnected}
            maxLength={64}
            autoComplete="off"
          />
          <p className="hint">Abre dos pestañas con la misma sala para probar dos clientes.</p>
        </div>

        <div className="actions">
          <button
            type="button"
            onClick={connect}
            disabled={isConnected || isBlocked}
          >
            Conectar
          </button>
          <button type="button" onClick={disconnect} disabled={!isConnected}>
            Desconectar
          </button>
        </div>

        <div className="field">
          <label htmlFor="message">Mensaje de prueba</label>
          <input
            id="message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            maxLength={200}
          />
        </div>

        <div className="actions">
          <button type="button" onClick={sendPing} disabled={status !== "abierto"}>
            Enviar mensaje
          </button>
          <button type="button" onClick={incrementCounter} disabled={isBlocked}>
            Incrementar contador
          </button>
          <button type="button" onClick={refreshState} disabled={isBlocked}>
            Leer estado persistido
          </button>
        </div>
      </section>

      <section className="panel" aria-labelledby="log-title">
        <h2 id="log-title">Registro de eventos</h2>
        <div className="log" role="log" aria-live="polite" ref={logRef}>
          {log.length === 0 ? (
            <p className="hint">Todavía no hay eventos.</p>
          ) : (
            <ol>
              {log.map((entry) => (
                <li key={entry.id}>
                  <time dateTime={new Date(entry.at).toISOString()}>{formatTime(entry.at)}</time>
                  <span>{entry.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    </main>
  );
}
