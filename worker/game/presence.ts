/**
 * Presencia del lobby derivada de sockets vivos.
 *
 * La columna `members.connected` es solo una caché para persistencia; la
 * verdad es la lista de WebSockets aceptados por el Durable Object. Un
 * jugador puede tener varias pestañas y un cierre/error puede llegar
 * después de que otra conexión ya esté abierta, así que la presencia nunca
 * debe depender de un único evento de socket.
 */
export interface SocketPresence<T> {
  socket: T;
  playerId: string | null;
}

/** Ids de jugadores con al menos una conexión viva. */
export function connectedPlayerIds<T>(
  sockets: readonly SocketPresence<T>[],
): Set<string> {
  const ids = new Set<string>();
  for (const entry of sockets) {
    if (entry.playerId !== null) ids.add(entry.playerId);
  }
  return ids;
}

/**
 * Indica si al jugador le queda otra conexión distinta de la que se está
 * cerrando. Evita marcar como desconectado a quien abrió otra pestaña o se
 * reconectó antes de que llegara el cierre del socket anterior.
 */
export function hasOtherConnection<T>(
  sockets: readonly SocketPresence<T>[],
  playerId: string,
  closing: T,
): boolean {
  return sockets.some(
    (entry) => entry.socket !== closing && entry.playerId === playerId,
  );
}
