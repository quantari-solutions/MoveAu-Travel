/**
 * Claude models Ask MoveAU may use, mapped to their rows in the pricing
 * register. A model without a price is never called. Kept apart from the
 * SDK code so the browser prototype can share the route without the SDK.
 */
const SKUS: Record<string, string> = {
  'claude-opus-5-5': 'anthropic-claude-opus-5-5',
  'claude-sonnet-5-5': 'anthropic-claude-sonnet-5-5',
  'claude-haiku-5-5': 'anthropic-claude-haiku-5-5',
};

/** Register SKU stem for a model (add -input or -output), or null when its price is not in the register. */
export function modelSku(model: string): string | null {
  return SKUS[model] ?? null;
}
