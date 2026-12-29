/**
 * Quota left on every Antigravity account, recorded by the proxy. Antigravity reports only the
 * current amounts; the history is what was observed.
 */

import { isRecord } from '@/utils/helpers';
import type { AntigravityUsageAccount, AntigravityUsageWindow } from '@/types';
import { recordedUsageApi } from './recordedUsage';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Unix seconds to epoch ms; the proxy sends 0 for an instant it does not know. */
const instant = (value: unknown): number | null =>
  typeof value === 'number' && value > 0 ? value * 1000 : null;

const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);

const normalizeWindow = (raw: Record<string, unknown>): AntigravityUsageWindow => ({
  group: text(raw.group),
  id: text(raw.id),
  label: text(raw.label),
  length: text(raw.length),
  resetAt: instant(raw.reset_at),
  readings: records(raw.readings)
    .flatMap(({ at, remaining }) => {
      const observedAt = instant(at);
      return observedAt !== null && typeof remaining === 'number'
        ? [{ at: observedAt, remaining }]
        : [];
    })
    .sort((a, b) => a.at - b.at),
});

export const normalizeAntigravityUsage = (raw: unknown): AntigravityUsageAccount[] =>
  records(isRecord(raw) ? raw.accounts : null).map((account) => ({
    authIndex: text(account.auth_index),
    plan: text(account.plan),
    error: text(account.error),
    observedAt: instant(account.observed_at),
    windows: records(account.windows).map(normalizeWindow),
  }));

export const antigravityUsageApi = recordedUsageApi(
  '/observability/usage/antigravity',
  normalizeAntigravityUsage
);
