/**
 * Reglas y DTOs de la partida individual (Fase 3).
 *
 * Este módulo no contiene el banco de palabras: el servidor lo mantiene
 * fuera del bundle del cliente para no filtrar respuestas.
 */

export type GamePhase = "WORD_SELECTION" | "DRAWING" | "ROUND_RESULTS" | "MATCH_RESULTS";

export const GAME_ROUNDS_OPTIONS = [1, 3, 5, 7] as const;
export const GAME_TURN_SECONDS_OPTIONS = [30, 60, 80, 100] as const;

export const DEFAULT_GAME_SETTINGS: GameSettings = { rounds: 3, turnSeconds: 80 };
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
  youAreDrawer: boolean;
  /** Instante de inicio de la partida; el cliente lo usa para reiniciar el chat. */
  matchStartedAt: number;
  /** Solo para el dibujante durante `DRAWING`. */
  word: string | null;
  /** Solo para el dibujante durante `WORD_SELECTION`. */
  wordOptions: WordOptionView[] | null;
  roundResult: RoundResultView | null;
  winnerIds: string[];
}

export function parseGameSettings(value: unknown): GameSettings | null {
  if (value === undefined) return DEFAULT_GAME_SETTINGS;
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

  return { rounds, turnSeconds };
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

/** Puntos del adivinador según el orden de acierto (0-based). */
export function scoreForGuessOrder(order: number): number {
  if (order <= 0) return 100;
  if (order === 1) return 80;
  if (order === 2) return 60;
  return 40;
}

/** Puntos del dibujante al cerrar el turno. */
export function scoreForDrawer(correctCount: number, guesserCount: number): number {
  if (correctCount <= 0) return 0;
  return correctCount >= guesserCount ? 100 : 50;
}

/** Índice del dibujante dentro de la lista ordenada de participantes. */
export function turnDrawerIndex(turn: number, playerCount: number): number {
  if (playerCount <= 0) return 0;
  return ((turn % playerCount) + playerCount) % playerCount;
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
