/**
 * Banco de palabras de las Fases 3 y 4. Vive solo en el Worker: nunca se
 * incluye en el bundle del cliente para no filtrar las respuestas.
 */

import {
  difficultyForWord,
  type WordCategory,
  type WordDifficulty,
} from "../../shared/game";

export interface WordEntry {
  word: string;
  category: string;
  difficulty: WordDifficulty;
}

interface RawWordEntry {
  word: string;
  category: WordCategory;
}

const WORD_ENTRIES: readonly RawWordEntry[] = [
  // Animales
  { word: "jirafa", category: "Animales" },
  { word: "tortuga", category: "Animales" },
  { word: "delfín", category: "Animales" },
  { word: "elefante", category: "Animales" },
  { word: "mariposa", category: "Animales" },
  { word: "pingüino", category: "Animales" },
  { word: "caballo", category: "Animales" },
  { word: "serpiente", category: "Animales" },
  { word: "ballena", category: "Animales" },
  { word: "erizo", category: "Animales" },
  // Comida
  { word: "pizza", category: "Comida" },
  { word: "hamburguesa", category: "Comida" },
  { word: "helado", category: "Comida" },
  { word: "sandía", category: "Comida" },
  { word: "espagueti", category: "Comida" },
  { word: "plátano", category: "Comida" },
  { word: "queso", category: "Comida" },
  { word: "galleta", category: "Comida" },
  { word: "tortilla", category: "Comida" },
  { word: "cereza", category: "Comida" },
  // Objetos
  { word: "paraguas", category: "Objetos" },
  { word: "reloj", category: "Objetos" },
  { word: "guitarra", category: "Objetos" },
  { word: "teléfono", category: "Objetos" },
  { word: "maleta", category: "Objetos" },
  { word: "tijeras", category: "Objetos" },
  { word: "bombilla", category: "Objetos" },
  { word: "espejo", category: "Objetos" },
  { word: "martillo", category: "Objetos" },
  { word: "linterna", category: "Objetos" },
  // Lugares
  { word: "castillo", category: "Lugares" },
  { word: "playa", category: "Lugares" },
  { word: "montaña", category: "Lugares" },
  { word: "biblioteca", category: "Lugares" },
  { word: "puente", category: "Lugares" },
  { word: "faro", category: "Lugares" },
  { word: "pirámide", category: "Lugares" },
  { word: "cascada", category: "Lugares" },
  { word: "volcán", category: "Lugares" },
  { word: "desierto", category: "Lugares" },
  // Naturaleza
  { word: "árbol", category: "Naturaleza" },
  { word: "nube", category: "Naturaleza" },
  { word: "arcoíris", category: "Naturaleza" },
  { word: "estrella", category: "Naturaleza" },
  { word: "rayo", category: "Naturaleza" },
  { word: "flor", category: "Naturaleza" },
  { word: "luna", category: "Naturaleza" },
  { word: "isla", category: "Naturaleza" },
  { word: "bosque", category: "Naturaleza" },
  { word: "nieve", category: "Naturaleza" },
  // Transporte
  { word: "bicicleta", category: "Transporte" },
  { word: "cohete", category: "Transporte" },
  { word: "barco", category: "Transporte" },
  { word: "tren", category: "Transporte" },
  { word: "avión", category: "Transporte" },
  { word: "patinete", category: "Transporte" },
  { word: "submarino", category: "Transporte" },
  { word: "helicóptero", category: "Transporte" },
  // Deportes
  { word: "fútbol", category: "Deportes" },
  { word: "baloncesto", category: "Deportes" },
  { word: "tenis", category: "Deportes" },
  { word: "natación", category: "Deportes" },
  { word: "ciclismo", category: "Deportes" },
  { word: "esquí", category: "Deportes" },
  { word: "boxeo", category: "Deportes" },
  { word: "golf", category: "Deportes" },
  // Profesiones
  { word: "médico", category: "Profesiones" },
  { word: "bombero", category: "Profesiones" },
  { word: "astronauta", category: "Profesiones" },
  { word: "cocinero", category: "Profesiones" },
  { word: "pintor", category: "Profesiones" },
  { word: "policía", category: "Profesiones" },
  { word: "músico", category: "Profesiones" },
  { word: "jardinero", category: "Profesiones" },
  // Fantasía
  { word: "dragón", category: "Fantasía" },
  { word: "unicornio", category: "Fantasía" },
  { word: "fantasma", category: "Fantasía" },
  { word: "sirena", category: "Fantasía" },
  { word: "robot", category: "Fantasía" },
  { word: "bruja", category: "Fantasía" },
  { word: "vampiro", category: "Fantasía" },
  { word: "hada", category: "Fantasía" },
];

export const WORD_BANK: readonly WordEntry[] = WORD_ENTRIES.map((entry) => ({
  ...entry,
  difficulty: difficultyForWord(entry.word),
}));
