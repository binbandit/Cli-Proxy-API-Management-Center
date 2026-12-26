import type { HiggsfieldCredits } from '@/types';
import type { Pool } from '../pool/poolModel';

/**
 * The balance as a pool of one account, so it charts like the quota pools. Higgsfield reports
 * no refill date, so the pool has none and its projection assumes none.
 */
export function higgsfieldPool(credits: HiggsfieldCredits | null): Pool | null {
  const latest = credits?.readings[credits.readings.length - 1];
  if (!credits || !latest) return null;
  return {
    id: 'higgsfield',
    sourceLabel: 'Higgsfield',
    provider: 'higgsfield',
    kind: 'other',
    periodMs: null,
    unit: 'credits',
    accounts: [
      {
        authIndex: 'higgsfield',
        title: 'Higgsfield',
        email: '',
        plan: credits.plan,
        weight: 1,
        remaining: latest.remaining,
        resetAt: null,
        observedAt: latest.at,
        error: credits.error,
        samples: credits.readings,
        recentSamples: credits.readings,
      },
    ],
  };
}
