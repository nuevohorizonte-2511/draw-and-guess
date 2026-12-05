/**
 * Variables de entorno que no forman parte de `wrangler.jsonc`.
 *
 * `POC_ACCESS_KEY` se configura como secreto con
 * `wrangler secret put POC_ACCESS_KEY` (remoto) o en `.dev.vars` (local).
 */
interface Env {
  POC_ACCESS_KEY?: string;
}
