/**
 * Guarda temporal de acceso a la POC de la Fase 0.
 *
 * Mientras la prueba técnica siga expuesta en un preview, `/api/poc/*` exige
 * una clave compartida. Se retira en la Fase 1 junto con el resto de la POC.
 */

/** Comparación en tiempo constante para cadenas de la misma longitud. */
function equalInConstantTime(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

/**
 * Solo permite el acceso si hay una clave configurada y coincide.
 * Sin secreto configurado se deniega todo: el despliegue falla cerrado.
 */
export function isPocAccessAllowed(provided: string | null, expected: string | undefined): boolean {
  if (typeof expected !== "string" || expected.length === 0) return false;
  if (typeof provided !== "string" || provided.length === 0) return false;
  return equalInConstantTime(provided, expected);
}
