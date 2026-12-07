import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  CHAT_MAX_LENGTH,
  DEFAULT_GAME_SETTINGS,
  GAME_ROUNDS_OPTIONS,
  GAME_TURN_SECONDS_OPTIONS,
  type GamePhase,
  type GameSettings,
  type GameView,
} from "../../../shared/game";
import type {
  ChatEventView,
  RoomPlayerView,
  RoomStatus,
} from "../../../shared/room-protocol";
import { Avatar } from "../../components/Avatar";

interface GamePanelProps {
  status: RoomStatus;
  game: GameView | null;
  players: RoomPlayerView[];
  youId: string;
  isHost: boolean;
  connected: boolean;
  messages: ChatEventView[];
  serverOffset: number;
  onStart: (settings: GameSettings) => void;
  onSelectWord: (optionId: string) => void;
  onChat: (text: string) => void;
}

const PHASE_TITLES: Record<GamePhase, string> = {
  WORD_SELECTION: "Elección de palabra",
  DRAWING: "Turno de dibujo",
  ROUND_RESULTS: "Fin del turno",
  MATCH_RESULTS: "Resultado final",
};

function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function useCountdown(endsAt: number | null, serverOffset: number): number | null {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (endsAt === null) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 250);
    return () => window.clearInterval(timer);
  }, [endsAt]);

  if (endsAt === null) return null;
  const remaining = Math.ceil((endsAt - (Date.now() + serverOffset)) / 1000);
  return Math.max(0, remaining);
}

function nameOf(game: GameView, playerId: string): string {
  return game.scores.find((score) => score.playerId === playerId)?.displayName ?? "Jugador";
}

function sortedScores(game: GameView) {
  return [...game.scores].sort(
    (a, b) => b.points - a.points || a.displayName.localeCompare(b.displayName, "es"),
  );
}

function ScoreBoard({ game, youId }: { game: GameView; youId: string }) {
  const scores = sortedScores(game);

  return (
    <ol className="score-list" aria-label="Marcador">
      {scores.map((score, index) => (
        <li
          key={score.playerId}
          className={`score-row${score.playerId === youId ? " score-row--you" : ""}${
            score.connected ? "" : " score-row--offline"
          }`}
        >
          <span className="score-row__position">{index + 1}</span>
          <Avatar avatarId={score.avatarId} size="sm" dimmed={!score.connected} />
          <span className="score-row__name">
            {score.displayName}
            {score.playerId === youId ? " (tú)" : ""}
          </span>
          <span className="score-row__correct">{score.correctGuesses} aciertos</span>
          <span className="score-row__points">{score.points} pts</span>
        </li>
      ))}
    </ol>
  );
}

function ChatBox({
  game,
  messages,
  connected,
  onChat,
}: {
  game: GameView | null;
  messages: ChatEventView[];
  connected: boolean;
  onChat: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const logRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log !== null) log.scrollTop = log.scrollHeight;
  }, [messages.length]);

  const isGuessPhase = game?.phase === "DRAWING" && !game.youAreDrawer;
  const placeholder = isGuessPhase
    ? "Escribe tu respuesta…"
    : game?.phase === "DRAWING"
      ? "Chat del dibujante…"
      : "Mensaje para la sala…";

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    onChat(trimmed);
    setText("");
  };

  return (
    <div className="chat">
      <ol className="chat__log" ref={logRef} aria-live="polite" aria-label="Chat de la partida">
        {messages.length === 0 ? (
          <li className="chat__empty">Todavía no hay mensajes.</li>
        ) : (
          messages.map((message) => (
            <li key={message.id} className={`chat__line chat__line--${message.kind}`}>
              {message.kind === "system" || message.kind === "correct" ? (
                <span>{message.text}</span>
              ) : (
                <>
                  <span className="chat__author">{message.displayName}:</span>{" "}
                  <span>{message.text}</span>
                </>
              )}
            </li>
          ))
        )}
      </ol>
      <form className="chat__form" onSubmit={submit}>
        <input
          type="text"
          value={text}
          maxLength={CHAT_MAX_LENGTH}
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={!connected}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" disabled={!connected || text.trim().length === 0}>
          Enviar
        </button>
      </form>
    </div>
  );
}

function StartControls({
  players,
  isHost,
  connected,
  onStart,
}: {
  players: RoomPlayerView[];
  isHost: boolean;
  connected: boolean;
  onStart: (settings: GameSettings) => void;
}) {
  const [rounds, setRounds] = useState<number>(DEFAULT_GAME_SETTINGS.rounds);
  const [turnSeconds, setTurnSeconds] = useState<number>(DEFAULT_GAME_SETTINGS.turnSeconds);
  const connectedCount = players.filter((player) => player.connected).length;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onStart({ rounds, turnSeconds });
  };

  if (!isHost) {
    return (
      <p className="hint">
        El anfitrión puede iniciar la partida cuando haya al menos dos jugadores conectados.
      </p>
    );
  }

  return (
    <form className="start-form" onSubmit={submit}>
      <label className="field">
        <span>Rondas</span>
        <select value={rounds} onChange={(event) => setRounds(Number(event.target.value))}>
          {GAME_ROUNDS_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {value} {value === 1 ? "ronda" : "rondas"}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Tiempo por turno</span>
        <select
          value={turnSeconds}
          onChange={(event) => setTurnSeconds(Number(event.target.value))}
        >
          {GAME_TURN_SECONDS_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {value} segundos
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={!connected || connectedCount < 2}>
        {connectedCount < 2 ? "Faltan jugadores" : "Iniciar partida"}
      </button>
    </form>
  );
}

export function GamePanel({
  status,
  game,
  players,
  youId,
  isHost,
  connected,
  messages,
  serverOffset,
  onStart,
  onSelectWord,
  onChat,
}: GamePanelProps) {
  const remaining = useCountdown(game?.phaseEndsAt ?? null, serverOffset);

  if (game === null) {
    return (
      <section className="panel game-panel" aria-labelledby="game-start-title">
        <div className="game-head">
          <div>
            <p className="eyebrow">Partida individual</p>
            <h2 id="game-start-title">Preparados para jugar</h2>
            <p className="hint">
              Se necesitan al menos dos jugadores conectados. Cada ronda, todos dibujan una vez.
            </p>
          </div>
        </div>
        <StartControls
          players={players}
          isHost={isHost}
          connected={connected}
          onStart={onStart}
        />
      </section>
    );
  }

  const drawerName = nameOf(game, game.drawerId);
  const correctNames = game.correctPlayerIds.map((id) => nameOf(game, id));
  const winners = game.winnerIds.map((id) => nameOf(game, id));
  const isGuessing = game.phase === "DRAWING" && !game.youAreDrawer;

  return (
    <section className="panel game-panel" aria-labelledby="game-phase-title">
      <div className="game-head">
        <div>
          <p className="eyebrow">
            Ronda {game.round} de {game.totalRounds} · Turno {game.turn + 1} de{" "}
            {game.totalTurns}
          </p>
          <h2 id="game-phase-title">{PHASE_TITLES[game.phase]}</h2>
          {game.phase === "WORD_SELECTION" && (
            <p className="hint">
              {game.youAreDrawer
                ? "Elige una de las tres palabras para dibujar."
                : `${drawerName} está eligiendo palabra…`}
            </p>
          )}
          {game.phase === "DRAWING" && (
            <p className="hint">
              {game.youAreDrawer
                ? "Dibuja la palabra sin escribirla en el chat."
                : `${drawerName} está dibujando. Escribe tu respuesta en el chat.`}
            </p>
          )}
          {game.phase === "ROUND_RESULTS" && (
            <p className="hint">Preparando el siguiente turno…</p>
          )}
          {game.phase === "MATCH_RESULTS" && (
            <p className="hint">
              {winners.length === 0
                ? "Nadie ha puntuado esta partida."
                : `Ganador${winners.length === 1 ? "" : "es"}: ${winners.join(", ")}.`}
            </p>
          )}
        </div>
        {remaining !== null && (
          <div className="game-timer" aria-label={`Quedan ${remaining} segundos`}>
            <span className="game-timer__value">{formatSeconds(remaining)}</span>
            <span className="game-timer__label">
              {game.phase === "DRAWING" ? "para dibujar" : "restantes"}
            </span>
          </div>
        )}
      </div>

      {game.phase === "WORD_SELECTION" && game.wordOptions !== null && (
        <div className="word-options" role="group" aria-label="Elige una palabra">
          {game.wordOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              className="word-option"
              onClick={() => onSelectWord(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      {game.phase === "WORD_SELECTION" && game.wordOptions === null && (
        <p className="word-waiting" aria-live="polite">
          Esperando la palabra de {drawerName}…
        </p>
      )}

      {(game.phase === "DRAWING" || game.phase === "ROUND_RESULTS") && (
        <div className="word-status">
          <p className="word-status__label">
            {game.phase === "DRAWING"
              ? game.category ?? "Palabra"
              : `La palabra era «${game.word ?? game.roundResult?.word ?? ""}»`}
          </p>
          {game.phase === "DRAWING" && (
            <p className="word-mask" aria-label="Palabra oculta">
              {game.youAreDrawer ? game.word : game.wordMask}
            </p>
          )}
          {game.phase === "DRAWING" && (
            <p className="hint">
              {game.wordLength} letras · {game.revealedPositions.length} pista
              {game.revealedPositions.length === 1 ? "" : "s"} revelada
              {game.revealedPositions.length === 1 ? "" : "s"}
            </p>
          )}
          {game.phase === "ROUND_RESULTS" && game.roundResult !== null && (
            <p className="hint">
              {correctNames.length === 0
                ? "Nadie acertó."
                : `Acertaron: ${correctNames.join(", ")}.`}{" "}
              El dibujante sumó {game.roundResult.drawerPoints} puntos.
            </p>
          )}
        </div>
      )}

      {game.phase === "DRAWING" && correctNames.length > 0 && (
        <p className="guess-feed" aria-live="polite">
          ✅ {correctNames.join(", ")} {correctNames.length === 1 ? "ha" : "han"} acertado.
        </p>
      )}

      {game.phase === "MATCH_RESULTS" && (
        <p className="match-result" aria-live="polite">
          {winners.length === 0
            ? "Partida terminada sin puntos."
            : `🏆 ${winners.join(", ")}`}
        </p>
      )}

      {game.phase === "MATCH_RESULTS" && isHost && (
        <div className="actions">
          <button
            type="button"
            onClick={() =>
              onStart({ rounds: game.totalRounds, turnSeconds: game.turnSeconds })
            }
            disabled={!connected}
          >
            Jugar otra vez
          </button>
        </div>
      )}

      <div className="game-columns">
        <div>
          <h3 className="game-subtitle">Marcador</h3>
          <ScoreBoard game={game} youId={youId} />
        </div>
        <div>
          <h3 className="game-subtitle">
            {isGuessing ? "Respuestas y chat" : "Chat"}
          </h3>
          <ChatBox
            game={game}
            messages={messages}
            connected={connected}
            onChat={onChat}
          />
        </div>
      </div>

      {status === "MATCH_RESULTS" && !isHost && (
        <p className="hint">El anfitrión puede iniciar una revancha.</p>
      )}
    </section>
  );
}
