import { describe, expect, it } from "vitest";

import {
  DEFAULT_GAME_SETTINGS,
  HINT_REVEAL_FRACTIONS,
  buildWordMask,
  chooseHintPosition,
  countWordLetters,
  maxHintLetters,
  normalizeGuess,
  parseGameSettings,
  roundForTurn,
  scoreForDrawer,
  scoreForGuessOrder,
  turnDrawerIndex,
} from "../../shared/game";
import { hintDeadlines, hintsForElapsed, pickWordOptions } from "../../worker/game/logic";
import type { WordEntry } from "../../worker/game/words";

describe("parseGameSettings", () => {
  it("usa los valores por defecto si no se envían ajustes", () => {
    expect(parseGameSettings(undefined)).toEqual(DEFAULT_GAME_SETTINGS);
  });

  it("acepta solo rondas y tiempos permitidos", () => {
    expect(parseGameSettings({ rounds: 5, turnSeconds: 60 })).toEqual({
      rounds: 5,
      turnSeconds: 60,
    });
    expect(parseGameSettings({ rounds: 1, turnSeconds: 30 })).toEqual({
      rounds: 1,
      turnSeconds: 30,
    });
  });

  it("rechaza valores fuera de la lista blanca", () => {
    expect(parseGameSettings({ rounds: 2, turnSeconds: 60 })).toBeNull();
    expect(parseGameSettings({ rounds: 3, turnSeconds: 45 })).toBeNull();
    expect(parseGameSettings({ rounds: "3", turnSeconds: 80 })).toBeNull();
    expect(parseGameSettings(null)).toBeNull();
  });
});

describe("normalización y máscara", () => {
  it("ignora mayúsculas, tildes y espacios repetidos", () => {
    expect(normalizeGuess("  Delfín  ")).toBe("delfin");
    expect(normalizeGuess("ARCO   IRIS")).toBe("arco iris");
    expect(normalizeGuess("pingüino")).toBe("pinguino");
  });

  it("cuenta solo letras y conserva espacios y guiones en la máscara", () => {
    expect(countWordLetters("delfín")).toBe(6);
    expect(countWordLetters("arco iris")).toBe(8);
    expect(countWordLetters("paraguas")).toBe(8);
    expect(buildWordMask("tortuga", [0, 3])).toBe("T__T___");
    expect(buildWordMask("arco iris", [0])).toBe("A___ ____");
  });
});

describe("puntuación y turnos", () => {
  it("asigna puntos según el orden de acierto", () => {
    expect(scoreForGuessOrder(0)).toBe(100);
    expect(scoreForGuessOrder(1)).toBe(80);
    expect(scoreForGuessOrder(2)).toBe(60);
    expect(scoreForGuessOrder(3)).toBe(40);
    expect(scoreForGuessOrder(9)).toBe(40);
  });

  it("puntúa al dibujante solo si alguien acierta", () => {
    expect(scoreForDrawer(0, 3)).toBe(0);
    expect(scoreForDrawer(1, 3)).toBe(50);
    expect(scoreForDrawer(3, 3)).toBe(100);
    expect(scoreForDrawer(2, 2)).toBe(100);
  });

  it("rota dibujantes y calcula la ronda", () => {
    expect(turnDrawerIndex(0, 3)).toBe(0);
    expect(turnDrawerIndex(1, 3)).toBe(1);
    expect(turnDrawerIndex(3, 3)).toBe(0);
    expect(turnDrawerIndex(4, 3)).toBe(1);
    expect(turnDrawerIndex(0, 0)).toBe(0);
    expect(roundForTurn(0, 3)).toBe(1);
    expect(roundForTurn(2, 3)).toBe(1);
    expect(roundForTurn(3, 3)).toBe(2);
  });
});

describe("pistas", () => {
  it("nunca revela todas las letras", () => {
    expect(maxHintLetters(2)).toBe(0);
    expect(maxHintLetters(3)).toBe(1);
    expect(maxHintLetters(6)).toBe(2);
    expect(maxHintLetters(12)).toBe(2);
  });

  it("elige posiciones ocultas de forma determinista con el random inyectado", () => {
    expect(chooseHintPosition("tortuga", [], () => 0)).toBe(0);
    expect(chooseHintPosition("tortuga", [], () => 0.99)).toBe(6);
    expect(chooseHintPosition("tortuga", [0, 1, 2, 3, 4, 5], () => 0.5)).toBe(6);
    expect(chooseHintPosition("tortuga", [0, 1, 2, 3, 4, 5, 6], () => 0.5)).toBeNull();
  });

  it("revela como máximo dos letras según avanza el turno", () => {
    const atStart = hintsForElapsed("tortuga", [], 0.1, () => 0);
    const mid = hintsForElapsed("tortuga", [], 0.5, () => 0);
    const late = hintsForElapsed("tortuga", [], 0.9, () => 0);

    expect(atStart).toEqual([]);
    expect(mid).toHaveLength(1);
    expect(late).toHaveLength(2);
    expect(late.length).toBeLessThan(countWordLetters("tortuga"));
    expect(HINT_REVEAL_FRACTIONS).toHaveLength(2);
  });

  it("calcula los avisos de pista sin superar el límite", () => {
    const deadlines = hintDeadlines(100_000, 80, 0, 8);
    expect(deadlines).toHaveLength(2);
    expect(deadlines[0]).toBe(20_000 + 80_000 * HINT_REVEAL_FRACTIONS[0]);
    expect(hintDeadlines(100_000, 80, 2, 8)).toEqual([]);
    expect(hintDeadlines(100_000, 80, 0, 2)).toEqual([]);
  });
});

describe("pickWordOptions", () => {
  const bank: WordEntry[] = [
    { word: "jirafa", category: "Animales" },
    { word: "tortuga", category: "Animales" },
    { word: "pizza", category: "Comida" },
    { word: "jirafa", category: "Animales" },
  ];

  it("devuelve opciones distintas con identificadores estables", () => {
    const options = pickWordOptions(bank, 3, () => 0.5);
    expect(options).toHaveLength(3);
    expect(new Set(options.map((option) => option.word)).size).toBe(3);
    expect(options.map((option) => option.id)).toEqual(["opt_1", "opt_2", "opt_3"]);
    expect(options.every((option) => option.label === option.word)).toBe(true);
  });

  it("devuelve vacío con parámetros no válidos", () => {
    expect(pickWordOptions(bank, 0)).toEqual([]);
    expect(pickWordOptions([], 3)).toEqual([]);
  });
});
