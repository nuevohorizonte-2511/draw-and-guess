import { useState, type FormEvent } from "react";

import {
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
  type GameSettings,
} from "../../../shared/game";
import type { RoomCustomWordView, RoomPlayerView } from "../../../shared/room-protocol";

const MODE_LABELS: Record<GameMode, string> = {
  individual: "Partida individual",
  teams: "Partida por equipos",
};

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
  onSetTeam: (targetPlayerId: string, teamId: "A" | "B" | null) => void;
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

export interface LobbySetupProps {
  connected: boolean;
  players: RoomPlayerView[];
  isHost: boolean;
  customWords: RoomCustomWordView[];
  onStart: (settings: GameSettings) => void;
  onSetTeam: (targetPlayerId: string, teamId: "A" | "B" | null) => void;
  onAutoAssignTeams: () => void;
  onAddCustomWords: (words: string[]) => void;
  onRemoveCustomWord: (wordId: number) => void;
}

/** Panel de configuración que se muestra antes de empezar la partida. */
export function LobbySetup({
  connected,
  players,
  isHost,
  customWords,
  onStart,
  onSetTeam,
  onAutoAssignTeams,
  onAddCustomWords,
  onRemoveCustomWord,
}: LobbySetupProps) {
  return (
    <section className="panel game-panel" aria-labelledby="game-start-title">
      <div className="game-head">
        <div>
          <p className="eyebrow">Configuración de partida</p>
          <h2 id="game-start-title">Preparados para jugar</h2>
          <p className="hint">
            Se necesitan al menos dos jugadores conectados. Puedes jugar individual o por equipos,
            filtrar categorías y dificultad y añadir palabras de sala.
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
