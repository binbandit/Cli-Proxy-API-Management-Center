import type { AntigravityQuotaState, QuotaSample } from '@/types';

const MAX_READINGS = 120;

/**
 * Keep readings with the credential, so removing it or switching connections drops them. The
 * last answer stays while a newer read is pending or after it failed, so charts do not blink.
 */
export function withAntigravityHistory(
  previous: AntigravityQuotaState | undefined,
  next: AntigravityQuotaState,
  at: number
): AntigravityQuotaState {
  if (previous === next) return next;
  if (next.status !== 'success' || !next.groups.length) {
    if (!previous?.history) return next;
    const { groups, subscription, serverTimeOffsetMs, history } = previous;
    return { ...next, groups, subscription, serverTimeOffsetMs, history };
  }

  const history = new Map<string, QuotaSample[]>();
  for (const group of next.groups) {
    for (const bucket of group.buckets) {
      if (!Number.isFinite(bucket.remainingFraction)) continue;
      const key = `${group.id}:${bucket.id}`;
      const remaining = Math.max(0, Math.min(100, bucket.remainingFraction * 100));
      const readings = (previous?.history?.get(key) ?? []).filter((point) => point.at < at);
      readings.push({ at, remaining });
      history.set(key, readings.slice(-MAX_READINGS));
    }
  }
  return { ...next, history };
}
