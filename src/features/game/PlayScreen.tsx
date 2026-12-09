import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import {
  CHAT_MAX_LENGTH,
  TEAM_NAMES,
  type GamePhase,
  type GameView,
  type TeamId,
} from "../../../shared/game";
import type { ChatEventView, RoomPlayerView } from "../../../shared/room-protocol";
import { Avatar } from "../../components/Avatar";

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

function TeamBadge({ teamId }: { teamId: TeamId | null }) {
  if (teamId === null) return null;
  return (
    <span
      className={`team-badge team-badge--${teamId.toLowerCase()}`}
      aria-label={TEAM_NAMES[teamId]}
    >
      {teamId}
    </span>
  );
}

function ScoreBoard({ game, youId }: { game: GameView; youId: string }) {
  const scores = sortedScores(game);

  return (
    <ol className="score-list" aria-label="Marcador individual">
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
            <TeamBadge teamId={score.teamId} />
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
  game: GameView;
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

  const isGuessPhase = game.phase === "DRAWING" && !game.youAreDrawer;
  const placeholder = isGuessPhase
    ? "Escribe tu respuesta…"
    : game.phase === "DRAWING"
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

export interface PlayScreenProps {
  game: GameView;
  players: RoomPlayerView[];
  youId: string;
  isHost: boolean;
  connected: boolean;
  messages: ChatEventView[];
  serverOffset: number;
  /** Contenido del lienzo y sus controles. */
  canvas: ReactNode;
  onSelectWord: (optionId: string) => void;
  onChat: (text: string) => void;
  onStart: () => void;
}

/**
 * Pantalla de partida: tablero de dos columnas en escritorio (lienzo y
 * turno a la izquierda, marcador y chat a la derecha) y una sola columna
 * con barra de turno fija en móvil. Los paneles de sala y jugadores se
 * ocultan para que no haya que deslizar durante el juego.
 */
export function PlayScreen({
  game,
  players,
  youId,
  isHost,
  connected,
  messages,
  serverOffset,
  canvas,
  onSelectWord,
  onChat,
  onStart,
}: PlayScreenProps) {
  const remaining = useCountdown(game.phaseEndsAt, serverOffset);
  const drawerName = nameOf(game, game.drawerId);
  const correctNames = game.correctPlayerIds.map((id) => nameOf(game, id));
  const winners = game.winnerIds.map((id) => nameOf(game, id));
  const winningTeams = game.winnerTeamIds.map((id) => TEAM_NAMES[id]);
  const isGuessing = game.phase === "DRAWING" && !game.youAreDrawer;
  const progress =
    game.phaseEndsAt !== null && remaining !== null && game.turnSeconds > 0
      ? Math.max(0, Math.min(1, remaining / game.turnSeconds))
      : null;
  const timerUrgent = game.phase === "DRAWING" && progress !== null && progress < 0.2;
  const timerLabel =
    game.phase === "DRAWING"
      ? "para dibujar"
      : game.phase === "WORD_SELECTION"
        ? "para elegir"
        : "siguiente turno";

  return (
    <section className="play" aria-labelledby="play-title">
      <header className="play-header">
        <div className="play-header__meta">
          <p className="eyebrow">
            Ronda {game.round} de {game.totalRounds} · Turno {game.turn + 1} de{" "}
            {game.totalTurns}
          </p>
          <h1 id="play-title" className="play-header__title">
            {PHASE_TITLES[game.phase]}
          </h1>
          <p className="play-header__hint">
            {game.phase === "WORD_SELECTION" &&
              (game.youAreDrawer
                ? "Elige una de las tres palabras para dibujar."
                : `${drawerName} está eligiendo palabra…`)}
            {game.phase === "DRAWING" &&
              (game.youAreDrawer
                ? "Dibuja la palabra sin escribirla en el chat."
                : `${drawerName} está dibujando. Escribe tu respuesta en el chat.`)}
            {game.phase === "ROUND_RESULTS" && "Preparando el siguiente turno…"}
            {game.phase === "MATCH_RESULTS" &&
              (winners.length === 0
                ? "Nadie ha puntuado esta partida."
                : `Mejores jugadores: ${winners.join(", ")}.`) +
                (game.mode === "teams" && winningTeams.length > 0
                  ? ` Equipo ganador: ${winningTeams.join(" y ")}.`
                  : "")}
          </p>
        </div>

        {remaining !== null && (
          <div
            className={`game-timer${timerUrgent ? " game-timer--urgent" : ""}`}
            aria-label={`Quedan ${remaining} segundos`}
          >
            <span className="game-timer__value">{formatSeconds(remaining)}</span>
            <span className="game-timer__label">{timerLabel}</span>
            {progress !== null && game.phase === "DRAWING" && (
              <span className="game-timer__bar" aria-hidden="true">
                <span style={{ width: `${Math.round(progress * 100)}%` }} />
              </span>
            )}
          </div>
        )}
      </header>

      <div className="play-body">
        <div className="play-main">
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

          {game.phase === "DRAWING" && (
            <div className="word-status" aria-live="polite">
              <p className="word-status__label">{game.category ?? "Palabra"}</p>
              <p className="word-mask" aria-label="Palabra oculta">
                {game.youAreDrawer ? game.word : game.wordMask}
              </p>
              <p className="hint">
                {game.wordLength} letras · {game.revealedPositions.length} pista
                {game.revealedPositions.length === 1 ? "" : "s"} revelada
                {game.revealedPositions.length === 1 ? "" : "s"}
              </p>
            </div>
          )}

          <div className="canvas-stage">{canvas}</div>

          {game.phase === "DRAWING" && correctNames.length > 0 && (
            <p className="guess-feed" aria-live="polite">
              ✅ {correctNames.join(", ")} {correctNames.length === 1 ? "ha" : "han"} acertado.
            </p>
          )}

          {game.phase === "ROUND_RESULTS" && game.roundResult !== null && (
            <p className="round-feed" aria-live="polite">
              La palabra era «{game.word ?? game.roundResult.word}».{" "}
              {correctNames.length === 0
                ? "Nadie acertó."
                : `Acertaron: ${correctNames.join(", ")}.`}{" "}
              El dibujante sumó {game.roundResult.drawerPoints} puntos.
            </p>
          )}

          {game.phase === "MATCH_RESULTS" && (
            <p className="match-result" aria-live="polite">
              {game.mode === "teams"
                ? winningTeams.length === 0
                  ? "Partida terminada sin puntos de equipo."
                  : `🏆 ${winningTeams.join(" y ")}`
                : winners.length === 0
                  ? "Partida terminada sin puntos."
                  : `🏆 ${winners.join(", ")}`}
            </p>
          )}

          {game.phase === "MATCH_RESULTS" && isHost && (
            <div className="actions">
              <button type="button" onClick={onStart} disabled={!connected}>
                Jugar otra vez
              </button>
            </div>
          )}

          {game.phase === "MATCH_RESULTS" && !isHost && (
            <p className="hint">El anfitrión puede iniciar una revancha.</p>
          )}
        </div>

        <aside className="play-side" aria-label="Marcador y chat">
          <section className="side-block side-block--chat" aria-labelledby="chat-title">
            <h2 id="chat-title" className="game-subtitle">
              {isGuessing ? "Respuestas y chat" : "Chat"}
            </h2>
            <ChatBox game={game} messages={messages} connected={connected} onChat={onChat} />
          </section>

          <section className="side-block" aria-labelledby="score-title">
            <h2 id="score-title" className="game-subtitle">
              Marcador
            </h2>
            {game.mode === "teams" && (
              <ol className="team-board" aria-label="Marcador de equipos">
                {game.teams.map((team) => (
                  <li key={team.id} className={`team-card team-card--${team.id.toLowerCase()}`}>
                    <span className="team-card__name">{team.name}</span>
                    <span className="team-card__players">
                      {team.playerIds.map((id) => nameOf(game, id)).join(", ")}
                    </span>
                    <span className="team-card__points">{team.points} pts</span>
                  </li>
                ))}
              </ol>
            )}
            <div className="score-scroll">
              <ScoreBoard game={game} youId={youId} />
            </div>
          </section>
        </aside>
      </div>

      <details className="play-extra">
        <summary>Jugadores ({players.length})</summary>
        <ul className="player-grid">
          {players.map((player) => (
            <li
              key={player.id}
              className={`player-card${player.connected ? "" : " player-card--offline"}${
                player.id === game.drawerId ? " player-card--drawer" : ""
              }`}
            >
              <Avatar avatarId={player.avatarId} size="sm" dimmed={!player.connected} />
              <div className="player-card__body">
                <p className="player-card__name">
                  {player.displayName}
                  {player.id === youId ? " (tú)" : ""}
                </p>
                <p className="player-card__meta">
                  {player.isHost ? "👑 Anfitrión" : "Jugador"}
                  {player.id === game.drawerId ? " · Dibujando" : ""}
                  {player.teamId === null ? "" : ` · ${TEAM_NAMES[player.teamId]}`}
                  {player.connected ? "" : " · desconectado"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
