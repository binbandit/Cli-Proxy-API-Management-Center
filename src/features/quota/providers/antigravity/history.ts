import type { AntigravityQuotaState, QuotaSample } from '@/types';
import { HOUR_MS } from '@/utils/time/durations';

const MAX_READINGS = 120;

/** Keep readings with the credential, so removing it or switching connections drops them. */
export function withAntigravityHistory(
  previous: AntigravityQuotaState | undefined,
  next: AntigravityQuotaState,
  at: number
): AntigravityQuotaState {
  if (previous === next) return next;
  if (next.status !== 'success' || !next.groups.length) {
    return previous?.history ? { ...next, history: previous.history } : next;
  }

  const history = new Map<string, QuotaSample[]>();
  for (const group of next.groups) {
    for (const bucket of group.buckets) {
      if (!Number.isFinite(bucket.remainingFraction)) continue;
      const key = `${group.id}:${bucket.id}`;
      const remaining = Math.max(0, Math.min(100, bucket.remainingFraction * 100));
      const start =
        bucket.resetAtMs && bucket.periodHours
          ? bucket.resetAtMs - bucket.periodHours * HOUR_MS - (next.serverTimeOffsetMs ?? 0)
          : -Infinity;
      const readings = (previous?.history?.get(key) ?? []).filter(
        (point) => point.at >= start && point.at < at
      );
      readings.push({ at, remaining });
      history.set(key, readings.slice(-MAX_READINGS));
    }
  }
  return { ...next, history };
}
