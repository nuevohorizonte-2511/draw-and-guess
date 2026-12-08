import { describe, expect, it } from "vitest";

import {
  connectedPlayerIds,
  hasOtherConnection,
  type SocketPresence,
} from "../../worker/game/presence";

function socket(
  name: string,
  playerId: string | null,
): SocketPresence<{ name: string }> {
  return { socket: { name }, playerId };
}

describe("connectedPlayerIds", () => {
  it("ignora sockets sin identidad", () => {
    const ids = connectedPlayerIds([socket("a", "ana"), socket("b", null)]);
    expect([...ids]).toEqual(["ana"]);
  });

  it("colapsa varias pestañas del mismo jugador en una sola presencia", () => {
    const ids = connectedPlayerIds([
      socket("a1", "ana"),
      socket("a2", "ana"),
      socket("b1", "bea"),
    ]);
    expect([...ids].sort()).toEqual(["ana", "bea"]);
  });

  it("no reporta a nadie cuando no hay sockets", () => {
    expect(connectedPlayerIds([]).size).toBe(0);
  });
});

describe("hasOtherConnection", () => {
  it("mantiene la presencia si queda otra pestaña abierta", () => {
    const closing = { name: "vieja" };
    const sockets = [
      { socket: closing, playerId: "ana" },
      { socket: { name: "nueva" }, playerId: "ana" },
    ];
    expect(hasOtherConnection(sockets, "ana", closing)).toBe(true);
  });

  it("marca desconectado cuando el socket cerrado era el último", () => {
    const closing = { name: "unica" };
    const sockets = [{ socket: closing, playerId: "ana" }];
    expect(hasOtherConnection(sockets, "ana", closing)).toBe(false);
  });

  it("no confunde a otros jugadores con una conexión propia", () => {
    const closing = { name: "ana-1" };
    const sockets = [
      { socket: closing, playerId: "ana" },
      { socket: { name: "bea-1" }, playerId: "bea" },
    ];
    expect(hasOtherConnection(sockets, "ana", closing)).toBe(false);
  });
});
