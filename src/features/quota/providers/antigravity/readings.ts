/**
 * The proxy's Antigravity recording in Lamplighter's shape, so an account Lamplighter does not
 * record gets the same charts and rows.
 */

import type { TFunction } from 'i18next';
import type {
  AntigravityUsageAccount,
  AuthFileItem,
  LamplighterAccount,
  LamplighterGroup,
  LamplighterSeries,
  QuotaWindowKind,
} from '@/types';
import { antigravityPlanOf } from '@/services/api/antigravitySubscription';
import { getQuotaDisplayName } from '@/utils/quota/identity';
import { maskQuotaEmail } from '../../quotaLedgerModel';
import {
  antigravityPlanLabel,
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

/** Null until the proxy has read an amount for the account. */
export function antigravityReadings(
  { authIndex, plan, error, windows }: AntigravityUsageAccount,
  file: AuthFileItem,
  t: TFunction
): AntigravityReadings | null {
  const groups = new Map<string, LamplighterGroup>();
  const series: LamplighterSeries[] = [];
  for (const { group: groupName, id, label, length, resetAt, readings } of windows) {
    const latest = readings[readings.length - 1];
    if (!latest) continue;
    const key = `${authIndex}:${groupName}`;
    const group = groups.get(key) ?? {
      key,
      sourceLabel: antigravityPoolLabel(groupName),
      windows: [],
    };
    groups.set(key, group);
    const kind = WINDOW_KINDS[resolveAntigravityBucketLabelKey(label, length) ?? ''] ?? 'other';
    group.windows.push({
      id,
      label: antigravityWindowLabel({ label, window: length }, t),
      kind,
      remaining: latest.remaining,
      resetAt,
      observedAt: latest.at,
    });
    series.push({
      groupKey: key,
      windowId: id,
      kind,
      sourceLabel: group.sourceLabel,
      provider: 'antigravity',
      authIndex,
      samples: readings,
    });
  }
  if (series.length === 0) return null;

  const email = file.email || getQuotaDisplayName(file);
  return {
    account: {
      authIndex,
      provider: 'antigravity',
      title: maskQuotaEmail(email),
      email,
      plan:
        (plan &&
          antigravityPlanLabel(
            { plan: antigravityPlanOf(plan), tierId: plan, tierName: null },
            t
          )) ||
        '',
      defaultWeight: 1,
      unavailable: false,
      error,
      groups: [...groups.values()],
    },
    series,
  };
}
