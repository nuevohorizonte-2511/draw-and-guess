import { useSyncExternalStore } from "react";

/**
 * Router mínimo por ruta de navegador. La SPA ya tiene fallback de
 * servidor (`single-page-application`), así que no hace falta hash.
 */

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

function getSnapshot(): string {
  return window.location.pathname;
}

export function navigate(to: string): void {
  if (window.location.pathname === to) return;
  window.history.pushState({}, "", to);
  for (const listener of listeners) listener();
  window.scrollTo({ top: 0 });
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, getSnapshot, () => "/");
}

/** Devuelve el código de una ruta `/sala/CODE`. */
export function matchRoomPath(pathname: string): string | null {
  const match = /^\/sala\/([^/]+)\/?$/.exec(pathname);
  return match?.[1] ?? null;
}
