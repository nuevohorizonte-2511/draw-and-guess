import type { AvatarDefinition } from "../../shared/avatars";

export interface PlayerProfile {
  id: string;
  displayName: string;
  avatarId: string;
}

export interface RoomInfo {
  code: string;
  status: string;
  playerCount: number;
  capacity: number;
  canJoin: boolean;
  isMember: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
  });

  const payload = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const error = extractError(payload);
    throw new ApiError(response.status, error.code, error.message);
  }

  return payload as T;
}

function extractError(payload: unknown): { code: string; message: string } {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const error = (payload as { error: unknown }).error;
    if (typeof error === "object" && error !== null) {
      const record = error as Record<string, unknown>;
      return {
        code: typeof record.code === "string" ? record.code : "UNKNOWN",
        message: typeof record.message === "string" ? record.message : "Ha ocurrido un error.",
      };
    }
  }
  return { code: "UNKNOWN", message: "Ha ocurrido un error inesperado." };
}

export const api = {
  async getSession(): Promise<PlayerProfile | null> {
    try {
      const data = await request<{ player: PlayerProfile }>("/api/session");
      return data.player;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },

  async saveProfile(displayName: string, avatarId: string): Promise<PlayerProfile> {
    const data = await request<{ player: PlayerProfile }>("/api/session", {
      method: "POST",
      body: JSON.stringify({ displayName, avatarId }),
    });
    return data.player;
  },

  async getAvatars(): Promise<AvatarDefinition[]> {
    const data = await request<{ avatars: AvatarDefinition[] }>("/api/avatars");
    return data.avatars;
  },

  async createRoom(): Promise<{ id: string; code: string }> {
    const data = await request<{ room: { id: string; code: string } }>("/api/rooms", {
      method: "POST",
    });
    return data.room;
  },

  async getRoom(code: string): Promise<RoomInfo> {
    const data = await request<{ room: RoomInfo }>(`/api/rooms/${encodeURIComponent(code)}`);
    return data.room;
  },
};

export function shareUrl(code: string): string {
  return `${window.location.origin}/sala/${code}`;
}
