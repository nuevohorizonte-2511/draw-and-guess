/**
 * Utilidades puras de la partida que dependen del banco de palabras.
 * Se mantienen separadas del Durable Object para poder probarlas sin
 * levantar el runtime de Cloudflare.
 */

import {
  CUSTOM_WORD_CATEGORY,
  HINT_REVEAL_FRACTIONS,
  chooseHintPosition,
  countWordLetters,
  difficultyForWord,
  maxHintLetters,
  normalizeGuess,
  type GameSettings,
  type WordOptionView,
} from "../../shared/game";
import type { WordEntry } from "./words";

export interface WordOption extends WordOptionView {
  word: string;
  category: string;
}

function dedupeNormalized(entries: readonly WordEntry[]): WordEntry[] {
  const seen = new Set<string>();
  const unique: WordEntry[] = [];
  for (const entry of entries) {
    const key = normalizeGuess(entry.word);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }
  return unique;
}

/**
 * Construye el pool del turno combinando banco y palabras de sala.
 * Los filtros de categoría y dificultad se aplican al banco general; las
 * palabras de sala se incluyen siempre que su modo esté activo.
 */
export function buildWordPool(
  bank: readonly WordEntry[],
  customWords: readonly string[],
  settings: GameSettings,
): WordEntry[] {
  const customEntries: WordEntry[] = customWords.map((word) => ({
    word,
    category: CUSTOM_WORD_CATEGORY,
    difficulty: difficultyForWord(word),
  }));

  if (settings.customWordMode === "only") {
    return dedupeNormalized(customEntries);
  }

  const categories = new Set(settings.categories);
  const filteredBank = bank.filter(
    (entry) =>
      (categories.size === 0 || categories.has(entry.category)) &&
      (settings.difficulty === "any" || entry.difficulty === settings.difficulty),
  );

  return dedupeNormalized(
    settings.customWordMode === "mixed" ? [...filteredBank, ...customEntries] : filteredBank,
  );
}

/**
 * Devuelve las entradas que todavía no se usaron en la partida. La
 * comparación es por palabra normalizada para que las tildes o las
 * mayúsculas no permitan repetir una palabra ya dibujada.
 */
export function unusedWordEntries(
  entries: readonly WordEntry[],
  usedNormalized: ReadonlySet<string>,
): WordEntry[] {
  if (usedNormalized.size === 0) return [...entries];
  return entries.filter((entry) => !usedNormalized.has(normalizeGuess(entry.word)));
}

/** Baraja una copia y devuelve hasta `count` palabras distintas. */
export function pickWordOptions(
  entries: readonly WordEntry[],
  count: number,
  random: () => number = Math.random,
): WordOption[] {
  if (count <= 0 || entries.length === 0) return [];

  const pool = [...entries];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap] as WordEntry, pool[index] as WordEntry];
  }

  const used = new Set<string>();
  const options: WordOption[] = [];
  for (const entry of pool) {
    const key = normalizeGuess(entry.word);
    if (used.has(key)) continue;
    used.add(key);
    options.push({
      id: `opt_${options.length + 1}`,
      label: entry.word,
      word: entry.word,
      category: entry.category,
    });
    if (options.length >= count) break;
  }

  return options;
}

/**
 * Posiciones que deben estar reveladas en un instante del turno. Solo
 * avanza; nunca vuelve a ocultar letras.
 */
export function hintsForElapsed(
  word: string,
  revealed: readonly number[],
  elapsedRatio: number,
  random: () => number = Math.random,
): number[] {
  const letterCount = countWordLetters(word);
  const limit = maxHintLetters(letterCount);
  const next = [...revealed];

  for (let index = 0; index < HINT_REVEAL_FRACTIONS.length; index += 1) {
    const threshold = HINT_REVEAL_FRACTIONS[index];
    if (threshold === undefined || elapsedRatio < threshold) break;
    if (next.length >= limit) break;
    const position = chooseHintPosition(word, next, random);
    if (position === null) break;
    next.push(position);
  }

  return next;
}

/** Instantes (UTC ms) en los que el servidor debe intentar revelar pistas. */
export function hintDeadlines(
  phaseEndsAt: number,
  turnSeconds: number,
  revealedCount: number,
  letterCount: number,
): number[] {
  const duration = turnSeconds * 1000;
  const startedAt = phaseEndsAt - duration;
  const limit = maxHintLetters(letterCount);
  const deadlines: number[] = [];

  for (let index = 0; index < HINT_REVEAL_FRACTIONS.length; index += 1) {
    if (revealedCount + index >= limit) break;
    const threshold = HINT_REVEAL_FRACTIONS[index];
    if (threshold === undefined) break;
    deadlines.push(startedAt + duration * threshold);
  }

  return deadlines;
}
