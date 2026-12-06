/**
 * Catálogo cerrado de avatares. Se representa con emoji y color para no
 * depender de archivos externos ni de subidas de imágenes.
 */

export interface AvatarDefinition {
  id: string;
  emoji: string;
  label: string;
  color: string;
}

export const AVATARS: readonly AvatarDefinition[] = [
  { id: "zorro", emoji: "🦊", label: "Zorro", color: "#f97316" },
  { id: "panda", emoji: "🐼", label: "Panda", color: "#64748b" },
  { id: "rana", emoji: "🐸", label: "Rana", color: "#22c55e" },
  { id: "pulpo", emoji: "🐙", label: "Pulpo", color: "#ec4899" },
  { id: "tigre", emoji: "🐯", label: "Tigre", color: "#f59e0b" },
  { id: "buho", emoji: "🦉", label: "Búho", color: "#8b5cf6" },
  { id: "dino", emoji: "🦖", label: "Dinosaurio", color: "#16a34a" },
  { id: "gato", emoji: "🐱", label: "Gato", color: "#eab308" },
  { id: "koala", emoji: "🐨", label: "Koala", color: "#94a3b8" },
  { id: "mono", emoji: "🐵", label: "Mono", color: "#a16207" },
  { id: "pinguino", emoji: "🐧", label: "Pingüino", color: "#0ea5e9" },
  { id: "abeja", emoji: "🐝", label: "Abeja", color: "#ca8a04" },
];

const AVATAR_IDS: ReadonlySet<string> = new Set(AVATARS.map((avatar) => avatar.id));

export const DEFAULT_AVATAR_ID = AVATARS[0]?.id ?? "zorro";

export function isAvatarId(value: unknown): value is string {
  return typeof value === "string" && AVATAR_IDS.has(value);
}

export function getAvatar(id: string): AvatarDefinition {
  return AVATARS.find((avatar) => avatar.id === id) ?? AVATARS[0]!;
}
