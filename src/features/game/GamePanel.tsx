import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  CHAT_MAX_LENGTH,
  CUSTOM_WORD_MAX_LENGTH,
  CUSTOM_WORDS_MAX,
  CUSTOM_WORDS_MAX_PER_MESSAGE,
  CUSTOM_WORD_MODE_LABELS,
  CUSTOM_WORD_MODES,
  DEFAULT_GAME_SETTINGS,
  DIFFICULTY_FILTERS,
  GAME_MODES,
  GAME_ROUNDS_OPTIONS,
  GAME_TURN_SECONDS_OPTIONS,
  TEAM_IDS,
  TEAM_NAMES,
  WORD_CATEGORIES,
  WORD_DIFFICULTY_LABELS,
  WORD_OPTIONS_COUNT,
  type CustomWordMode,
  type DifficultyFilter,
  type GameMode,
  type GamePhase,
  type GameSettings,
  type GameView,
  type TeamId,
} from "../../../shared/game";
import type {
  ChatEventView,
  RoomCustomWordView,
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
  customWords: RoomCustomWordView[];
  onStart: (settings: GameSettings) => void;
  onSelectWord: (optionId: string) => void;
  onChat: (text: string) => void;
  onSetTeam: (targetPlayerId: string, teamId: TeamId | null) => void;
  onAutoAssignTeams: () => void;
  onAddCustomWords: (words: string[]) => void;
  onRemoveCustomWord: (wordId: number) => void;
}

const PHASE_TITLES: Record<GamePhase, string> = {
  WORD_SELECTION: "Elección de palabra",
  DRAWING: "Turno de dibujo",
  ROUND_RESULTS: "Fin del turno",
  MATCH_RESULTS: "Resultado final",
};

const MODE_LABELS: Record<GameMode, string> = {
  individual: "Partida individual",
  teams: "Partida por equipos",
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

function TeamBoard({ game }: { game: GameView }) {
  if (game.teams.length === 0) return null;

  return (
    <ol className="team-board" aria-label="Marcador de equipos">
      {game.teams.map((team) => (
        <li key={team.id} className={`team-card team-card--${team.id.toLowerCase()}`}>
          <span className="team-card__name">{team.name}</span>
          <span className="team-card__players">
            {team.playerIds.map((playerId) => nameOf(game, playerId)).join(", ")}
          </span>
          <span className="team-card__points">{team.points} pts</span>
        </li>
      ))}
    </ol>
  );
}

function TeamBadge({ teamId }: { teamId: TeamId | null }) {
  if (teamId === null) return null;
  return (
    <span className={`team-badge team-badge--${teamId.toLowerCase()}`} aria-label={TEAM_NAMES[teamId]}>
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
  customWords,
  onStart,
  onSetTeam,
  onAutoAssignTeams,
  onAddCustomWords,
  onRemoveCustomWord,
}: {
  players: RoomPlayerView[];
  isHost: boolean;
  connected: boolean;
  customWords: RoomCustomWordView[];
  onStart: (settings: GameSettings) => void;
  onSetTeam: (targetPlayerId: string, teamId: TeamId | null) => void;
  onAutoAssignTeams: () => void;
  onAddCustomWords: (words: string[]) => void;
  onRemoveCustomWord: (wordId: number) => void;
}) {
  const [rounds, setRounds] = useState<number>(DEFAULT_GAME_SETTINGS.rounds);
  const [turnSeconds, setTurnSeconds] = useState<number>(DEFAULT_GAME_SETTINGS.turnSeconds);
  const [mode, setMode] = useState<GameMode>(DEFAULT_GAME_SETTINGS.mode);
  const [categories, setCategories] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<DifficultyFilter>(DEFAULT_GAME_SETTINGS.difficulty);
  const [customWordMode, setCustomWordMode] = useState<CustomWordMode>(
    DEFAULT_GAME_SETTINGS.customWordMode,
  );
  const [importText, setImportText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const connectedPlayers = players.filter((player) => player.connected);
  const connectedCount = connectedPlayers.length;
  const teamACount = connectedPlayers.filter((player) => player.teamId === "A").length;
  const teamBCount = connectedPlayers.filter((player) => player.teamId === "B").length;
  const teamsValid = mode !== "teams" || (teamACount > 0 && teamBCount > 0);
  const showCustomWords = customWordMode !== "off";

  const toggleCategory = (category: string, checked: boolean) => {
    setCategories((current) =>
      checked ? [...current, category] : current.filter((item) => item !== category),
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onStart({ rounds, turnSeconds, mode, categories, difficulty, customWordMode });
  };

  const addWords = () => {
    const words = importText
      .split(/[\n,]+/)
      .map((word) => word.trim())
      .filter((word) => word.length > 0);

    if (words.length === 0) return;
    if (words.length > CUSTOM_WORDS_MAX_PER_MESSAGE) {
      setLocalError(`Puedes añadir como máximo ${CUSTOM_WORDS_MAX_PER_MESSAGE} palabras a la vez.`);
      return;
    }
    setLocalError(null);
    onAddCustomWords(words);
    setImportText("");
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
      <div className="start-fields">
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
        <label className="field">
          <span>Modo</span>
          <select value={mode} onChange={(event) => setMode(event.target.value as GameMode)}>
            {GAME_MODES.map((value) => (
              <option key={value} value={value}>
                {MODE_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Dificultad</span>
          <select
            value={difficulty}
            onChange={(event) => setDifficulty(event.target.value as DifficultyFilter)}
          >
            {DIFFICULTY_FILTERS.map((value) => (
              <option key={value} value={value}>
                {value === "any" ? "Cualquiera" : WORD_DIFFICULTY_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="start-section">
        <legend>Categorías</legend>
        <p className="hint">Sin ninguna marcada se usan todas las categorías generales.</p>
        <div className="category-grid">
          {WORD_CATEGORIES.map((category) => (
            <label key={category} className="category-option">
              <input
                type="checkbox"
                checked={categories.includes(category)}
                onChange={(event) => toggleCategory(category, event.target.checked)}
              />
              <span>{category}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {mode === "teams" && (
        <section className="start-section" aria-labelledby="teams-setup-title">
          <div className="start-section__head">
            <h3 id="teams-setup-title">Equipos</h3>
            <button
              type="button"
              className="button--secondary button--small"
              onClick={onAutoAssignTeams}
            >
              Reparto automático
            </button>
          </div>
          <p className="hint">
            Cada equipo necesita al menos un jugador conectado. El reparto automático los equilibra.
          </p>
          <ul className="team-setup-list">
            {players.map((player) => (
              <li key={player.id} className="team-setup-row">
                <span className="team-setup-row__name">
                  {player.displayName}
                  {player.connected ? "" : " · desconectado"}
                </span>
                <select
                  value={player.teamId ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    onSetTeam(player.id, value === "A" || value === "B" ? value : null);
                  }}
                  aria-label={`Equipo de ${player.displayName}`}
                >
                  <option value="">Sin equipo</option>
                  {TEAM_IDS.map((teamId) => (
                    <option key={teamId} value={teamId}>
                      {TEAM_NAMES[teamId]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          <p className={teamsValid ? "hint" : "alert alert--error"}>
            Equipo A: {teamACount} conectado{teamACount === 1 ? "" : "s"} · Equipo B: {teamBCount}{" "}
            conectado{teamBCount === 1 ? "" : "s"}
          </p>
        </section>
      )}

      <fieldset className="start-section">
        <legend>Palabras personalizadas</legend>
        <label className="field">
          <span>Uso en la partida</span>
          <select
            value={customWordMode}
            onChange={(event) => setCustomWordMode(event.target.value as CustomWordMode)}
          >
            {CUSTOM_WORD_MODES.map((value) => (
              <option key={value} value={value}>
                {CUSTOM_WORD_MODE_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          {customWords.length} de {CUSTOM_WORDS_MAX} palabras en esta sala. Solo tú puedes verlas.
          Se guardan en esta sala y no se comparten.
        </p>
        {customWords.length === 0 ? (
          <p className="hint">Todavía no hay palabras de sala.</p>
        ) : (
          <ul className="custom-word-list" aria-label="Palabras personalizadas">
            {customWords.map((item) => (
              <li key={item.id} className="custom-word-chip">
                <span>{item.word}</span>
                <button
                  type="button"
                  className="button--danger button--small"
                  onClick={() => onRemoveCustomWord(item.id)}
                  aria-label={`Eliminar ${item.word}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className="field">
          <span>Añadir o importar</span>
          <textarea
            value={importText}
            rows={3}
            maxLength={CUSTOM_WORDS_MAX_PER_MESSAGE * (CUSTOM_WORD_MAX_LENGTH + 1)}
            placeholder="Una palabra por línea o separadas por comas"
            onChange={(event) => setImportText(event.target.value)}
          />
        </label>
        <div className="actions">
          <button
            type="button"
            className="button--secondary"
            onClick={addWords}
            disabled={importText.trim().length === 0}
          >
            Añadir palabras
          </button>
        </div>
        {showCustomWords && customWords.length < WORD_OPTIONS_COUNT && customWordMode === "only" && (
          <p className="alert alert--error" role="status">
            Añade al menos {WORD_OPTIONS_COUNT} palabras para poder jugar solo con ellas.
          </p>
        )}
      </fieldset>

      {localError !== null && (
        <p className="alert alert--error" role="alert">
          {localError}
        </p>
      )}

      <div className="actions">
        <button type="submit" disabled={!connected || connectedCount < 2 || !teamsValid}>
          {connectedCount < 2
            ? "Faltan jugadores"
            : !teamsValid
              ? "Completa ambos equipos"
              : "Iniciar partida"}
        </button>
      </div>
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
  customWords,
  onStart,
  onSelectWord,
  onChat,
  onSetTeam,
  onAutoAssignTeams,
  onAddCustomWords,
  onRemoveCustomWord,
}: GamePanelProps) {
  const remaining = useCountdown(game?.phaseEndsAt ?? null, serverOffset);

  if (game === null) {
    return (
      <section className="panel game-panel" aria-labelledby="game-start-title">
        <div className="game-head">
          <div>
            <p className="eyebrow">Configuración de partida</p>
            <h2 id="game-start-title">Preparados para jugar</h2>
            <p className="hint">
              Se necesitan al menos dos jugadores conectados. Puedes jugar individual o por
              equipos, filtrar categorías y dificultad y añadir palabras de sala.
            </p>
          </div>
        </div>
        <StartControls
          players={players}
          isHost={isHost}
          connected={connected}
          customWords={customWords}
          onStart={onStart}
          onSetTeam={onSetTeam}
          onAutoAssignTeams={onAutoAssignTeams}
          onAddCustomWords={onAddCustomWords}
          onRemoveCustomWord={onRemoveCustomWord}
        />
      </section>
    );
  }

  const drawerName = nameOf(game, game.drawerId);
  const correctNames = game.correctPlayerIds.map((id) => nameOf(game, id));
  const winners = game.winnerIds.map((id) => nameOf(game, id));
  const winningTeams = game.winnerTeamIds.map((id) => TEAM_NAMES[id]);
  const isGuessing = game.phase === "DRAWING" && !game.youAreDrawer;

  return (
    <section className="panel game-panel" aria-labelledby="game-phase-title">
      <div className="game-head">
        <div>
          <p className="eyebrow">
            {MODE_LABELS[game.mode]} · Ronda {game.round} de {game.totalRounds} · Turno{" "}
            {game.turn + 1} de {game.totalTurns}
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
                : `Mejores jugadores: ${winners.join(", ")}.`}
              {game.mode === "teams" && winningTeams.length > 0
                ? ` Equipo ganador: ${winningTeams.join(" y ")}.`
                : ""}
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
          <button type="button" onClick={() => onStart(game.settings)} disabled={!connected}>
            Jugar otra vez
          </button>
        </div>
      )}

      <div className="game-columns">
        <div>
          <h3 className="game-subtitle">Marcador</h3>
          {game.mode === "teams" && <TeamBoard game={game} />}
          <ScoreBoard game={game} youId={youId} />
        </div>
        <div>
          <h3 className="game-subtitle">{isGuessing ? "Respuestas y chat" : "Chat"}</h3>
          <ChatBox game={game} messages={messages} connected={connected} onChat={onChat} />
        </div>
      </div>

      {status === "MATCH_RESULTS" && !isHost && (
        <p className="hint">El anfitrión puede iniciar una revancha.</p>
      )}
    </section>
  );
}
