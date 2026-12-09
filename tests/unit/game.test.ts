import { describe, expect, it } from "vitest";

import {
  CUSTOM_WORD_CATEGORY,
  DEFAULT_GAME_SETTINGS,
  HINT_REVEAL_FRACTIONS,
  WORD_CATEGORIES,
  WORD_DIFFICULTIES,
  allGuessersCorrect,
  autoAssignTeams,
  buildWordMask,
  chooseHintPosition,
  countWordLetters,
  difficultyForWord,
  interleaveTeams,
  matchWinners,
  maxHintLetters,
  normalizeGuess,
  parseCustomWord,
  parseGameSettings,
  roundForTurn,
  scoreForDrawer,
  scoreForGuess,
  turnDrawerIndex,
  type GameSettings,
  type TeamId,
} from "../../shared/game";
import {
  buildWordPool,
  hintDeadlines,
  hintsForElapsed,
  pickWordOptions,
  unusedWordEntries,
} from "../../worker/game/logic";
import { WORD_BANK, type WordEntry } from "../../worker/game/words";

describe("parseGameSettings", () => {
  it("usa los valores por defecto si no se envían ajustes", () => {
    expect(parseGameSettings(undefined)).toEqual(DEFAULT_GAME_SETTINGS);
  });

  it("acepta rondas y tiempos permitidos y rellena los ajustes nuevos", () => {
    expect(parseGameSettings({ rounds: 5, turnSeconds: 60 })).toEqual({
      ...DEFAULT_GAME_SETTINGS,
      rounds: 5,
      turnSeconds: 60,
    });
    expect(parseGameSettings({ rounds: 1, turnSeconds: 30 })).toEqual({
      ...DEFAULT_GAME_SETTINGS,
      rounds: 1,
      turnSeconds: 30,
    });
  });

  it("acepta equipos, categorías, dificultad y palabras de sala", () => {
    expect(
      parseGameSettings({
        rounds: 3,
        turnSeconds: 80,
        mode: "teams",
        categories: ["Animales", "Comida"],
        difficulty: "hard",
        customWordMode: "mixed",
      }),
    ).toEqual({
      rounds: 3,
      turnSeconds: 80,
      mode: "teams",
      categories: ["Animales", "Comida"],
      difficulty: "hard",
      customWordMode: "mixed",
    });
  });

  it("rechaza valores fuera de la lista blanca", () => {
    expect(parseGameSettings({ rounds: 2, turnSeconds: 60 })).toBeNull();
    expect(parseGameSettings({ rounds: 3, turnSeconds: 45 })).toBeNull();
    expect(parseGameSettings({ rounds: "3", turnSeconds: 80 })).toBeNull();
    expect(parseGameSettings(null)).toBeNull();
  });

  it("valida modo, categorías, dificultad y palabras de sala", () => {
    const base = { rounds: 3, turnSeconds: 80 };

    expect(parseGameSettings({ ...base, mode: "duo" })).toBeNull();
    expect(parseGameSettings({ ...base, categories: "Animales" })).toBeNull();
    expect(parseGameSettings({ ...base, categories: ["Inventada"] })).toBeNull();
    expect(parseGameSettings({ ...base, categories: ["Animales", "Animales"] })).toBeNull();
    expect(parseGameSettings({ ...base, difficulty: "extreme" })).toBeNull();
    expect(parseGameSettings({ ...base, customWordMode: "on" })).toBeNull();
    // Un `null` explícito no equivale a omitir el campo: se rechaza en vez
    // de aplicar valores por defecto silenciosamente.
    expect(parseGameSettings({ ...base, mode: null })).toBeNull();
    expect(parseGameSettings({ ...base, difficulty: null })).toBeNull();
    expect(parseGameSettings({ ...base, customWordMode: null })).toBeNull();
  });
});

describe("palabras personalizadas", () => {
  it("recorta, reduce espacios y conserva tildes y guiones", () => {
    expect(parseCustomWord("  Dragón   Azul  ")).toBe("Dragón Azul");
    expect(parseCustomWord("arco-iris")).toBe("arco-iris");
    expect(parseCustomWord("pingüino")).toBe("pingüino");
    expect(parseCustomWord("l'illa")).toBe("l'illa");
  });

  it("rechaza vacíos, longitudes fuera de rango, HTML y dígitos", () => {
    for (const value of [
      "",
      "a",
      "x".repeat(41),
      "<script>alert(1)</script>",
      "pizza123",
      "dos\npalabras",
      5,
      null,
    ]) {
      expect(parseCustomWord(value), String(value)).toBeNull();
    }
  });

  it("deriva la dificultad de la longitud de la palabra", () => {
    expect(difficultyForWord("pizza")).toBe("easy");
    expect(difficultyForWord("tortuga")).toBe("medium");
    expect(difficultyForWord("astronauta")).toBe("hard");
    expect(difficultyForWord("avión")).toBe("easy");
  });
});

describe("equipos", () => {
  it("reparte automáticamente y equilibra cuando es posible", () => {
    expect(autoAssignTeams(["a", "b", "c"])).toEqual({ a: "A", b: "B", c: "A" });
    expect(autoAssignTeams(["a", "b", "c", "d"])).toEqual({
      a: "A",
      b: "B",
      c: "A",
      d: "B",
    });

    const odd = autoAssignTeams(["a", "b", "c", "d", "e"]);
    const values = Object.values(odd);
    const countA = values.filter((team) => team === "A").length;
    const countB = values.filter((team) => team === "B").length;
    expect(Math.abs(countA - countB)).toBe(1);
  });

  it("intercala equipos y respeta el orden interno", () => {
    const players: Array<{ id: string; team: TeamId | null }> = [
      { id: "a1", team: "A" },
      { id: "a2", team: "A" },
      { id: "b1", team: "B" },
      { id: "b2", team: "B" },
    ];
    expect(interleaveTeams(players, (player) => player.team).map((player) => player.id)).toEqual([
      "a1",
      "b1",
      "a2",
      "b2",
    ]);

    const uneven: Array<{ id: string; team: TeamId | null }> = [
      { id: "a1", team: "A" },
      { id: "a2", team: "A" },
      { id: "a3", team: "A" },
      { id: "b1", team: "B" },
      { id: "b2", team: "B" },
    ];
    expect(interleaveTeams(uneven, (player) => player.team).map((player) => player.id)).toEqual([
      "a1",
      "b1",
      "a2",
      "b2",
      "a3",
    ]);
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
  it("pondera los puntos del adivinador por orden y tiempo", () => {
    // Al empezar el turno se obtiene la base completa del orden.
    expect(scoreForGuess(0, 80_000, 80)).toBe(100);
    expect(scoreForGuess(1, 80_000, 80)).toBe(85);
    expect(scoreForGuess(2, 80_000, 80)).toBe(70);
    expect(scoreForGuess(3, 80_000, 80)).toBe(55);
    expect(scoreForGuess(9, 80_000, 80)).toBe(55);
    // Al agotarse el tiempo se aplica el suelo del 40 %.
    expect(scoreForGuess(0, 0, 80)).toBe(40);
    expect(scoreForGuess(1, 0, 80)).toBe(34);
    // A mitad del turno, el factor es 0,7.
    expect(scoreForGuess(0, 40_000, 80)).toBe(70);
    expect(scoreForGuess(1, 40_000, 80)).toBe(60);
  });

  it("adivinar antes siempre vale más que después en el mismo instante", () => {
    for (const remaining of [80_000, 60_000, 40_000, 20_000, 1_000]) {
      const first = scoreForGuess(0, remaining, 80);
      const second = scoreForGuess(1, remaining, 80);
      const third = scoreForGuess(2, remaining, 80);
      const fourth = scoreForGuess(3, remaining, 80);
      expect(first > second).toBe(true);
      expect(second > third).toBe(true);
      expect(third > fourth).toBe(true);
    }
  });

  it("un acierto rápido posterior supera a uno lento anterior", () => {
    expect(scoreForGuess(1, 72_000, 80)).toBeGreaterThan(
      scoreForGuess(0, 8_000, 80),
    );
  });

  it("acota el tiempo restante a la duración del turno", () => {
    expect(scoreForGuess(0, 999_999, 80)).toBe(100);
    expect(scoreForGuess(0, -5_000, 80)).toBe(40);
    expect(scoreForGuess(0, 1_000, 0)).toBe(100);
  });

  it("puntúa al dibujante con el promedio de los aciertos", () => {
    expect(scoreForDrawer([])).toBe(0);
    expect(scoreForDrawer([94])).toBe(94);
    expect(scoreForDrawer([94, 72, 49])).toBe(72);
    expect(scoreForDrawer([100, 100])).toBe(100);
    expect(scoreForDrawer([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100])).toBe(100);
  });

  it("decide la partida por puntos y desempata por aciertos", () => {
    expect(
      matchWinners([
        { playerId: "a", points: 300, correctGuesses: 2 },
        { playerId: "b", points: 250, correctGuesses: 4 },
      ]),
    ).toEqual(["a"]);

    expect(
      matchWinners([
        { playerId: "a", points: 300, correctGuesses: 2 },
        { playerId: "b", points: 300, correctGuesses: 4 },
        { playerId: "c", points: 200, correctGuesses: 5 },
      ]),
    ).toEqual(["b"]);

    // Empate real: mismos puntos y mismos aciertos.
    expect(
      matchWinners([
        { playerId: "a", points: 300, correctGuesses: 3 },
        { playerId: "b", points: 300, correctGuesses: 3 },
      ]),
    ).toEqual(["a", "b"]);

    expect(matchWinners([{ playerId: "a", points: 0, correctGuesses: 0 }])).toEqual([]);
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

describe("banco de palabras", () => {
  it("mantiene categorías válidas, dificultad y palabras normalizadas únicas", () => {
    const categories = new Set<string>(WORD_CATEGORIES);
    const normalized = new Set<string>();

    for (const entry of WORD_BANK) {
      expect(categories.has(entry.category), entry.word).toBe(true);
      expect(WORD_DIFFICULTIES).toContain(entry.difficulty);
      expect(normalized.has(normalizeGuess(entry.word)), entry.word).toBe(false);
      normalized.add(normalizeGuess(entry.word));
    }
  });

  it("ofrece al menos 40 palabras por categoría y alguna difícil", () => {
    expect(WORD_BANK.length).toBe(360);
    for (const category of WORD_CATEGORIES) {
      const entries = WORD_BANK.filter((entry) => entry.category === category);
      expect(entries.length, category).toBeGreaterThanOrEqual(40);
      expect(
        entries.some((entry) => entry.difficulty === "hard"),
        `${category} sin palabras difíciles`,
      ).toBe(true);
    }
  });
});

describe("buildWordPool", () => {
  const bank: WordEntry[] = [
    { word: "pizza", category: "Comida", difficulty: "easy" },
    { word: "tortuga", category: "Animales", difficulty: "medium" },
    { word: "delfín", category: "Animales", difficulty: "medium" },
    { word: "astronauta", category: "Profesiones", difficulty: "hard" },
  ];

  const base: GameSettings = {
    ...DEFAULT_GAME_SETTINGS,
    categories: [],
    difficulty: "any",
    customWordMode: "off",
  };

  it("filtra el banco por categoría y dificultad", () => {
    expect(
      buildWordPool(bank, [], { ...base, categories: ["Animales"] }).map((entry) => entry.word),
    ).toEqual(["tortuga", "delfín"]);

    expect(
      buildWordPool(bank, [], { ...base, difficulty: "hard" }).map((entry) => entry.word),
    ).toEqual(["astronauta"]);
  });

  it("usa solo palabras de sala cuando corresponde", () => {
    const pool = buildWordPool(bank, ["Nave espacial", "Pizza"], {
      ...base,
      customWordMode: "only",
    });
    expect(pool.map((entry) => entry.word)).toEqual(["Nave espacial", "Pizza"]);
    expect(pool.every((entry) => entry.category === CUSTOM_WORD_CATEGORY)).toBe(true);
  });

  it("mezcla sin duplicar palabras normalizadas", () => {
    const pool = buildWordPool(bank, ["PIZZA", "Nave espacial"], {
      ...base,
      customWordMode: "mixed",
    });
    expect(pool.map((entry) => entry.word)).toEqual([
      "pizza",
      "tortuga",
      "delfín",
      "astronauta",
      "Nave espacial",
    ]);
  });

  it("ignora las palabras de sala si el modo está desactivado", () => {
    expect(buildWordPool(bank, ["Nave espacial"], base).map((entry) => entry.word)).toEqual([
      "pizza",
      "tortuga",
      "delfín",
      "astronauta",
    ]);
  });
});

describe("pickWordOptions", () => {
  const bank: WordEntry[] = [
    { word: "jirafa", category: "Animales", difficulty: "medium" },
    { word: "tortuga", category: "Animales", difficulty: "medium" },
    { word: "pizza", category: "Comida", difficulty: "easy" },
    { word: "jirafa", category: "Animales", difficulty: "medium" },
    { word: "JIRAFA", category: "Animales", difficulty: "medium" },
  ];

  it("devuelve opciones distintas con identificadores estables", () => {
    const options = pickWordOptions(bank, 3, () => 0.5);
    expect(options).toHaveLength(3);
    expect(new Set(options.map((option) => normalizeGuess(option.word))).size).toBe(3);
    expect(options.map((option) => option.id)).toEqual(["opt_1", "opt_2", "opt_3"]);
    expect(options.every((option) => option.label === option.word)).toBe(true);
  });

  it("devuelve vacío con parámetros no válidos", () => {
    expect(pickWordOptions(bank, 0)).toEqual([]);
    expect(pickWordOptions([], 3)).toEqual([]);
  });
});

describe("palabras usadas en la partida", () => {
  const bank: WordEntry[] = [
    { word: "jirafa", category: "Animales", difficulty: "medium" },
    { word: "tortuga", category: "Animales", difficulty: "medium" },
    { word: "pizza", category: "Comida", difficulty: "easy" },
  ];

  it("excluye las ya usadas comparando la forma normalizada", () => {
    const used = new Set([normalizeGuess("JIRAFA"), normalizeGuess("Pizza")]);
    expect(unusedWordEntries(bank, used).map((entry) => entry.word)).toEqual(["tortuga"]);
  });

  it("conserva todo el pool cuando no hay palabras usadas", () => {
    expect(unusedWordEntries(bank, new Set())).toEqual(bank);
  });

  it("devuelve vacío cuando se usaron todas", () => {
    const used = new Set(bank.map((entry) => normalizeGuess(entry.word)));
    expect(unusedWordEntries(bank, used)).toEqual([]);
  });
});

describe("cierre anticipado del turno", () => {
  it("se cierra solo cuando acertaron todos los adivinadores conectados", () => {
    expect(allGuessersCorrect(["a", "b"], ["a", "b"])).toBe(true);
    expect(allGuessersCorrect(["b", "a"], ["a", "b"])).toBe(true);
    expect(allGuessersCorrect(["a"], ["a", "b"])).toBe(false);
    expect(allGuessersCorrect([], ["a"])).toBe(false);
  });

  it("no se cierra sin adivinadores conectados", () => {
    expect(allGuessersCorrect([], [])).toBe(false);
    expect(allGuessersCorrect(["a"], [])).toBe(false);
  });

  it("ignora a los jugadores desconectados que no acertaron", () => {
    // El dibujante y los desconectados no forman parte de `guesserIds`.
    expect(allGuessersCorrect(["a"], ["a"])).toBe(true);
  });
});
