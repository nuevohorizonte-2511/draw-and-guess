/**
 * Reglas y DTOs de la partida (Fases 3 y 4).
 *
 * Este módulo no contiene el banco de palabras: el servidor lo mantiene
 * fuera del bundle del cliente para no filtrar respuestas.
 */

export type GamePhase = "WORD_SELECTION" | "DRAWING" | "ROUND_RESULTS" | "MATCH_RESULTS";
export type GameMode = "individual" | "teams";
export type TeamId = "A" | "B";
export type WordDifficulty = "easy" | "medium" | "hard";
export type DifficultyFilter = WordDifficulty | "any";
export type CustomWordMode = "off" | "only" | "mixed";

export const GAME_ROUNDS_OPTIONS = [1, 3, 5, 7] as const;
export const GAME_TURN_SECONDS_OPTIONS = [30, 60, 80, 100] as const;
export const GAME_MODES = ["individual", "teams"] as const;
export const TEAM_IDS = ["A", "B"] as const;
export const TEAM_NAMES: Record<TeamId, string> = { A: "Equipo A", B: "Equipo B" };
export const WORD_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export const WORD_DIFFICULTY_LABELS: Record<WordDifficulty, string> = {
  easy: "Fácil",
  medium: "Media",
  hard: "Difícil",
};
export const DIFFICULTY_FILTERS = ["any", ...WORD_DIFFICULTIES] as const;
export const CUSTOM_WORD_MODES = ["off", "only", "mixed"] as const;
export const CUSTOM_WORD_MODE_LABELS: Record<CustomWordMode, string> = {
  off: "No usar",
  only: "Solo palabras de la sala",
  mixed: "Mezclar con palabras generales",
};

/** Categorías visibles para filtrar el banco; no contienen palabras. */
export const WORD_CATEGORIES = [
  "Animales",
  "Comida",
  "Objetos",
  "Lugares",
  "Naturaleza",
  "Transporte",
  "Deportes",
  "Profesiones",
  "Fantasía",
] as const;
export type WordCategory = (typeof WORD_CATEGORIES)[number];

/** Categoría pública de las palabras añadidas por el anfitrión. */
export const CUSTOM_WORD_CATEGORY = "Sala";
export const CUSTOM_WORD_MIN_LENGTH = 2;
export const CUSTOM_WORD_MAX_LENGTH = 40;
export const CUSTOM_WORD_MAX_LETTERS = 40;
export const CUSTOM_WORDS_MAX = 100;
/** Tope por mensaje para que la importación por texto quepa en 8 KiB. */
export const CUSTOM_WORDS_MAX_PER_MESSAGE = 50;

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  rounds: 3,
  turnSeconds: 80,
  mode: "individual",
  categories: [],
  difficulty: "any",
  customWordMode: "off",
};
export const WORD_SELECTION_MS = 15_000;
export const ROUND_RESULTS_MS = 6_000;
export const WORD_OPTIONS_COUNT = 3;
export const CHAT_MAX_LENGTH = 200;
export const CHAT_HISTORY_LIMIT = 100;
/** Fracciones del turno en las que se revela una pista (si quedan letras). */
export const HINT_REVEAL_FRACTIONS = [0.45, 0.75] as const;

export interface GameSettings {
  rounds: number;
  turnSeconds: number;
  mode: GameMode;
  /** Lista vacía significa todas las categorías. */
  categories: string[];
  difficulty: DifficultyFilter;
  customWordMode: CustomWordMode;
}

export interface WordOptionView {
  id: string;
  label: string;
}

export interface GameScoreView {
  playerId: string;
  displayName: string;
  avatarId: string;
  points: number;
  correctGuesses: number;
  connected: boolean;
  teamId: TeamId | null;
}

export interface TeamScoreView {
  id: TeamId;
  name: string;
  points: number;
  playerIds: string[];
}

export interface RoundResultView {
  word: string;
  correctPlayerIds: string[];
  drawerPoints: number;
  scores: GameScoreView[];
}

/** Estado de partida filtrado por rol antes de enviarse al cliente. */
export interface GameView {
  phase: GamePhase;
  mode: GameMode;
  settings: GameSettings;
  round: number;
  totalRounds: number;
  turn: number;
  totalTurns: number;
  turnSeconds: number;
  drawerId: string;
  phaseEndsAt: number | null;
  wordLength: number;
  category: string | null;
  wordMask: string;
  revealedPositions: number[];
  correctPlayerIds: string[];
  scores: GameScoreView[];
  teams: TeamScoreView[];
  youAreDrawer: boolean;
  /** Instante de inicio de la partida; el cliente lo usa para reiniciar el chat. */
  matchStartedAt: number;
  /** Solo para el dibujante durante `DRAWING`. */
  word: string | null;
  /** Solo para el dibujante durante `WORD_SELECTION`. */
  wordOptions: WordOptionView[] | null;
  roundResult: RoundResultView | null;
  winnerIds: string[];
  winnerTeamIds: TeamId[];
}

function parseCategories(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > WORD_CATEGORIES.length) return null;

  const known = new Set<string>(WORD_CATEGORIES);
  const categories: string[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    if (typeof item !== "string" || !known.has(item) || seen.has(item)) return null;
    seen.add(item);
    categories.push(item);
  }

  return categories;
}

export function parseGameSettings(value: unknown): GameSettings | null {
  if (value === undefined) {
    return { ...DEFAULT_GAME_SETTINGS, categories: [] };
  }
  if (typeof value !== "object" || value === null) return null;

  const record = value as Record<string, unknown>;
  const rounds = record.rounds;
  const turnSeconds = record.turnSeconds;

  if (
    typeof rounds !== "number" ||
    !(GAME_ROUNDS_OPTIONS as readonly number[]).includes(rounds) ||
    typeof turnSeconds !== "number" ||
    !(GAME_TURN_SECONDS_OPTIONS as readonly number[]).includes(turnSeconds)
  ) {
    return null;
  }

  const mode = record.mode === undefined ? "individual" : record.mode;
  if (!(GAME_MODES as readonly unknown[]).includes(mode)) return null;

  const categories = parseCategories(record.categories);
  if (categories === null) return null;

  const difficulty = record.difficulty === undefined ? "any" : record.difficulty;
  if (!(DIFFICULTY_FILTERS as readonly unknown[]).includes(difficulty)) return null;

  const customWordMode = record.customWordMode === undefined ? "off" : record.customWordMode;
  if (!(CUSTOM_WORD_MODES as readonly unknown[]).includes(customWordMode)) return null;

  return {
    rounds,
    turnSeconds,
    mode: mode as GameMode,
    categories,
    difficulty: difficulty as DifficultyFilter,
    customWordMode: customWordMode as CustomWordMode,
  };
}

export function isTeamId(value: unknown): value is TeamId {
  return value === "A" || value === "B";
}

const CUSTOM_WORD_PATTERN = /^[\p{L}\p{M}]+(?:[ '\u2019-][\p{L}\p{M}]+)*$/u;

/**
 * Valida y normaliza una palabra personalizada. Solo admite letras,
 * marcas diacríticas, espacios, guiones y apóstrofes: nunca HTML.
 */
export function parseCustomWord(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // Un salto de línea o un carácter de control indica que el cliente no
  // separó correctamente la importación; se rechaza en vez de adivinar.
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;

  const word = value.trim().replace(/\s+/g, " ");
  if (word.length < CUSTOM_WORD_MIN_LENGTH || word.length > CUSTOM_WORD_MAX_LENGTH) {
    return null;
  }
  if (!CUSTOM_WORD_PATTERN.test(word)) return null;
  if (countWordLetters(word) > CUSTOM_WORD_MAX_LETTERS) return null;

  return word;
}

/** Reparto automático alterno: equilibra los equipos cuando es posible. */
export function autoAssignTeams(playerIds: readonly string[]): Record<string, TeamId> {
  const assignment: Record<string, TeamId> = {};
  for (const [index, playerId] of playerIds.entries()) {
    assignment[playerId] = index % 2 === 0 ? "A" : "B";
  }
  return assignment;
}

/**
 * Intercala los equipos para que los dibujantes alternen equipo siempre
 * que ambos tengan jugadores. Empieza por el equipo con más miembros.
 */
export function interleaveTeams<T>(
  items: readonly T[],
  teamOf: (item: T) => TeamId | null,
): T[] {
  const teamA: T[] = [];
  const teamB: T[] = [];
  const withoutTeam: T[] = [];

  for (const item of items) {
    const teamId = teamOf(item);
    if (teamId === "A") teamA.push(item);
    else if (teamId === "B") teamB.push(item);
    else withoutTeam.push(item);
  }

  const ordered: T[] = [];
  let indexA = 0;
  let indexB = 0;
  let takeA = teamA.length >= teamB.length;

  while (indexA < teamA.length || indexB < teamB.length) {
    if ((takeA && indexA < teamA.length) || indexB >= teamB.length) {
      const item = teamA[indexA];
      if (item !== undefined) ordered.push(item);
      indexA += 1;
    } else {
      const item = teamB[indexB];
      if (item !== undefined) ordered.push(item);
      indexB += 1;
    }
    takeA = !takeA;
  }

  return [...ordered, ...withoutTeam];
}

const COMBINING_MARKS = /\p{M}/gu;
const LETTER = /\p{L}/u;
const WHITESPACE = /\s+/g;

/** Normaliza una respuesta para compararla en servidor. */
export function normalizeGuess(value: string): string {
  return value
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(WHITESPACE, " ")
    .trim();
}

export function countWordLetters(word: string): number {
  let count = 0;
  for (const character of word) {
    if (LETTER.test(character)) count += 1;
  }
  return count;
}

/**
 * Dificultad derivada de la longitud: es determinista, se aplica igual al
 * banco y a las palabras de sala y no requiere etiquetar cada entrada.
 */
export function difficultyForWord(word: string): WordDifficulty {
  const letters = countWordLetters(word);
  if (letters <= 5) return "easy";
  if (letters <= 8) return "medium";
  return "hard";
}

/**
 * Devuelve la palabra enmascarada. Las letras no reveladas son `_`; los
 * espacios y guiones se conservan. Las letras reveladas se muestran en
 * mayúsculas para facilitar la lectura.
 */
export function buildWordMask(word: string, revealedPositions: readonly number[]): string {
  const revealed = new Set(revealedPositions);
  let letterIndex = 0;
  let mask = "";

  for (const character of word) {
    if (LETTER.test(character)) {
      mask += revealed.has(letterIndex) ? character.toUpperCase() : "_";
      letterIndex += 1;
    } else {
      mask += character;
    }
  }

  return mask;
}

/** Base por orden de acierto: primero, segundo, tercero y siguientes. */
const GUESS_BASE_BY_ORDER = [100, 85, 70, 55] as const;

/**
 * Factor de rapidez: 0,4 al agotarse el tiempo y 1,0 justo al empezar.
 * El suelo evita que un acierto tardío valga cero.
 */
const GUESS_MIN_SPEED_PERMILLE = 400;
const GUESS_MAX_SPEED_PERMILLE = 1000;

/**
 * Puntos del adivinador: base por orden de acierto (0-based) multiplicada
 * por la rapidez. Adivinar antes siempre suma más que adivinar después en
 * el mismo instante, y el tiempo restante modula ambos casos.
 */
export function scoreForGuess(
  order: number,
  remainingMs: number,
  turnSeconds: number,
): number {
  const base = GUESS_BASE_BY_ORDER[Math.min(Math.max(order, 0), 3)];
  if (turnSeconds <= 0) return base;

  const totalMs = turnSeconds * 1000;
  const remaining = Math.min(Math.max(remainingMs, 0), totalMs);
  // Factor de rapidez en milésimas enteras (400–1000) para evitar que la
  // aritmética binaria convierta 85 × 0,7 en 59,4999… y redondee a 59.
  const speedPermille =
    GUESS_MIN_SPEED_PERMILLE +
    Math.round(
      ((GUESS_MAX_SPEED_PERMILLE - GUESS_MIN_SPEED_PERMILLE) * remaining) / totalMs,
    );
  return Math.round((base * speedPermille) / 1000);
}

/**
 * Puntos del dibujante al cerrar el turno: promedio de los puntos que
 * obtuvieron los adivinadores. Así suma más cuantos más aciertan y cuanto
 * más rápido lo hacen; sin aciertos no recibe nada.
 */
export function scoreForDrawer(guesserPoints: readonly number[]): number {
  if (guesserPoints.length === 0) return 0;
  const total = guesserPoints.reduce((sum, points) => sum + points, 0);
  return Math.min(100, Math.round(total / guesserPoints.length));
}

/** Índice del dibujante dentro de la lista ordenada de participantes. */
export function turnDrawerIndex(turn: number, playerCount: number): number {
  if (playerCount <= 0) return 0;
  return ((turn % playerCount) + playerCount) % playerCount;
}

/**
 * Indica si ya acertaron todos los adivinadores que siguen conectados.
 * Un jugador desconectado no puede responder, así que no debe impedir
 * que el turno se cierre antes de tiempo. Sin adivinadores conectados
 * no se cierra por esta vía: el temporizador sigue siendo la autoridad.
 */
export function allGuessersCorrect(
  correctPlayerIds: readonly string[],
  guesserIds: readonly string[],
): boolean {
  if (guesserIds.length === 0) return false;
  const correct = new Set(correctPlayerIds);
  return guesserIds.every((playerId) => correct.has(playerId));
}

/**
 * Ganadores de la partida: la puntuación máxima decide y, a igualdad de
 * puntos, gana quien tenga más aciertos. Sin puntos no hay ganadores.
 */
export function matchWinners(
  players: readonly { playerId: string; points: number; correctGuesses: number }[],
): string[] {
  const best = players.reduce((max, player) => Math.max(max, player.points), 0);
  if (best <= 0) return [];
  const leaders = players.filter((player) => player.points === best);
  const mostGuesses = leaders.reduce(
    (max, player) => Math.max(max, player.correctGuesses),
    0,
  );
  return leaders
    .filter((player) => player.correctGuesses === mostGuesses)
    .map((player) => player.playerId);
}

/** Número de ronda (1-based) para un turno global (0-based). */
export function roundForTurn(turn: number, playerCount: number): number {
  if (playerCount <= 0) return 1;
  return Math.floor(turn / playerCount) + 1;
}

/**
 * Máximo de letras que se pueden revelar como pista. Se reserva al menos
 * una letra oculta para no regalar la palabra antes de tiempo.
 */
export function maxHintLetters(letterCount: number): number {
  if (letterCount <= 2) return 0;
  return Math.min(2, Math.max(1, Math.floor(letterCount / 3)));
}

/** Elige una posición de letra aún oculta; `null` si no quedan. */
export function chooseHintPosition(
  word: string,
  revealed: readonly number[],
  random: () => number = Math.random,
): number | null {
  const revealedSet = new Set(revealed);
  const available: number[] = [];
  const letterCount = countWordLetters(word);
  for (let index = 0; index < letterCount; index += 1) {
    if (!revealedSet.has(index)) available.push(index);
  }
  if (available.length === 0) return null;
  const picked = Math.min(available.length - 1, Math.floor(random() * available.length));
  return available[picked] ?? null;
}
