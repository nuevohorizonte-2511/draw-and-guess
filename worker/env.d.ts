/**
 * Variables de entorno que no forman parte de `wrangler.jsonc`.
 *
 * `SESSION_SIGNING_SECRET` se configura como secreto con
 * `wrangler secret put SESSION_SIGNING_SECRET` (remoto) o en `.dev.vars`.
 */
interface Env {
  SESSION_SIGNING_SECRET?: string;
}
