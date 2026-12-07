/**
 * Utilidades puras de la partida que dependen del banco de palabras.
 * Se mantienen separadas del Durable Object para poder probarlas sin
 * levantar el runtime de Cloudflare.
 */

import {
  HINT_REVEAL_FRACTIONS,
  chooseHintPosition,
  countWordLetters,
  maxHintLetters,
  type WordOptionView,
} from "../../shared/game";
import type { WordEntry } from "./words";

export interface WordOption extends WordOptionView {
  word: string;
  category: string;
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
    const key = entry.word.toLocaleLowerCase("es");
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
