/**
 * Limita acciones por IP dentro de un isolate.
 *
 * Es una primera barrera best-effort: no comparte estado entre isolates,
 * así que no sustituye un rate limit distribuido (Fase 7). Se documenta
 * para no presentarlo como garantía.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_KEYS = 5_000;
const buckets = new Map<string, Bucket>();

function prune(now: number): void {
  if (buckets.size < MAX_TRACKED_KEYS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function clientKey(request: Request, scope: string): string {
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  return `${scope}:${ip}`;
}

/** Devuelve true si la acción está permitida y consume un intento. */
export function consumeRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  prune(now);

  const bucket = buckets.get(key);
  if (bucket === undefined || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }

  if (bucket.count >= limit) return false;

  bucket.count += 1;
  return true;
}
