/**
 * Manual Antigravity reads in Lamplighter's shape, so an account Lamplighter does not record
 * gets the same charts, from the readings of this session only.
 */

import type { TFunction } from 'i18next';
import type {
  AntigravityQuotaState,
  LamplighterAccount,
  LamplighterSeries,
  QuotaWindowKind,
} from '@/types';
import {
  antigravityPoolLabel,
  antigravityWindowLabel,
  resolveAntigravityBucketLabelKey,
} from './labels';

const WINDOW_KINDS: Record<string, QuotaWindowKind> = {
  five_hour_limit: '5h',
  weekly_limit: '7d',
};

export interface AntigravityReadings {
  account: LamplighterAccount;
  series: LamplighterSeries[];
}

export function antigravityReadings(
  authIndex: string,
  title: string,
  quota: AntigravityQuotaState | undefined,
  t: TFunction
): AntigravityReadings | null {
  if (!quota?.history?.size) return null;
  const series: LamplighterSeries[] = [];
  const groups = quota.groups.map((group) => {
    const key = `${authIndex}:${group.id}`;
    const sourceLabel = antigravityPoolLabel(group.label);
    return {
      key,
      sourceLabel,
      windows: group.buckets.flatMap((bucket) => {
        // A bucket without a usable amount has no reading and stays off the charts.
        const samples = quota.history?.get(`${group.id}:${bucket.id}`);
        const latest = samples?.[samples.length - 1];
        if (!samples || !latest) return [];
        const kind =
          WINDOW_KINDS[resolveAntigravityBucketLabelKey(bucket.label, bucket.window) ?? ''] ??
          'other';
        series.push({
          groupKey: key,
          windowId: bucket.id,
          kind,
          sourceLabel,
          provider: 'antigravity',
          authIndex,
          samples,
        });
        return [
          {
            id: bucket.id,
            label: antigravityWindowLabel(bucket, t),
            kind,
            remaining: latest.remaining,
            resetAt:
              typeof bucket.resetAtMs === 'number'
                ? bucket.resetAtMs - (quota.serverTimeOffsetMs ?? 0)
                : null,
            observedAt: latest.at,
          },
        ];
      }),
    };
  });
  return {
    account: {
      authIndex,
      provider: 'antigravity',
      title,
      email: '',
      plan: '',
      defaultWeight: 1,
      unavailable: false,
      error: '',
      groups,
    },
    series,
  };
}
