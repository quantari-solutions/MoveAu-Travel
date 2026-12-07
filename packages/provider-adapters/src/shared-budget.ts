import { RequestBudget } from '@moveau/cost-engine';
import type { AdapterContext } from './types';

/**
 * One request budget shared by several adapters. Every TfNSW endpoint draws on
 * the same per-key daily quota, so the Car Park, hazards and vehicle adapters
 * must count against one budget, not one each.
 */
export interface SharedBudget {
  get(context: AdapterContext): RequestBudget;
}

export function sharedTfnswBudget(): SharedBudget {
  let budget: RequestBudget | null = null;
  return {
    get(context) {
      budget ??= new RequestBudget(context.config.TFNSW_DAILY_REQUEST_LIMIT, 24 * 3600_000, context.now());
      return budget;
    },
  };
}
