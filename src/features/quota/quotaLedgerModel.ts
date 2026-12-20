import type { TFunction } from 'i18next';
import type {
  AntigravityQuotaState,
  ClaudeQuotaState,
  CodexQuotaState,
  DevinQuotaState,
  KimiQuotaState,
  MetaQuotaState,
  XaiQuotaState,
} from '@/types';
import type { ChartPoint } from './pool/poolModel';
import type { QuotaCardState } from './providers';
import {
  resolveAntigravityBucketLabelKey,
  resolveAntigravityGroupLabelKey,
} from './providers/antigravity/labels';
import type { QuotaProviderType } from './providers/types';

export interface LedgerWindow {
  id: string;
  label: string;
  remaining: number | null;
  resetAtMs: number | null;
  periodHours: number | null;
  readings?: ChartPoint[];
}

const percent = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
const remaining = (used: number | null | undefined) =>
  typeof used === 'number' ? percent(100 - used) : null;
const instant = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Lamplighter shortens the model group names returned by Antigravity. */
function antigravityPoolLabel(label: string): string {
  switch (resolveAntigravityGroupLabelKey(label)) {
    case 'group_gemini_models':
      return 'Gemini';
    case 'group_claude_gpt_models':
      return 'Claude / GPT';
    default:
      return label.trim().replace(/\s+/g, ' ');
  }
}

/** Present the same observations as the provider cards; missing values stay unknown. */
export function ledgerWindows(
  type: QuotaProviderType,
  quota: QuotaCardState | undefined,
  t: TFunction,
  poolLabel?: string
): LedgerWindow[] {
  if (!quota || (quota.status !== 'success' && type !== 'claude')) return [];
  if (type === 'claude' || type === 'codex') {
    return (quota as ClaudeQuotaState | CodexQuotaState).windows.map((row) => ({
      id: row.id,
      label: row.labelKey
        ? t(row.labelKey, ('labelParams' in row ? row.labelParams : {}) ?? {})
        : row.label,
      remaining: remaining(row.usedPercent),
      resetAtMs: instant(row.resetAtMs),
      periodHours: row.periodHours ?? null,
    }));
  }
  if (type === 'antigravity' || type === 'plugin') {
    const { groups, history, serverTimeOffsetMs } = quota as AntigravityQuotaState;
    return groups.flatMap((group) => {
      const source = type === 'antigravity' ? antigravityPoolLabel(group.label) : null;
      if (source && poolLabel && source !== poolLabel) return [];
      return group.buckets.map((row) => {
        let label = row.label;
        if (source) {
          const key = resolveAntigravityBucketLabelKey(row.label, row.window);
          if (key === 'five_hour_limit') label = t('quota_management.window_5h');
          else if (key === 'weekly_limit') label = t('quota_management.window_7d');
          else if (key) label = t(`antigravity_quota.${key}`);
          if (!poolLabel) label = `${source} · ${label}`;
        }
        const id = `${group.id}:${row.id}`;
        const reset = instant(row.resetAtMs);
        return {
          id,
          readings: poolLabel
            ? undefined
            : history?.get(id)?.map(({ at, remaining }) => ({ at, value: remaining })),
          label,
          remaining: percent(row.remainingFraction * 100),
          resetAtMs: reset === null ? null : reset - (serverTimeOffsetMs ?? 0),
          periodHours: row.periodHours ?? null,
        };
      });
    });
  }
  if (type === 'kimi') {
    return (quota as KimiQuotaState).rows.map((row) => ({
      id: row.id,
      label: row.labelKey ? t(row.labelKey, row.labelParams ?? {}) : (row.label ?? ''),
      remaining:
        row.limit > 0
          ? percent(((row.limit - row.used) / row.limit) * 100)
          : row.used > 0
            ? 0
            : null,
      resetAtMs: instant(row.resetAtMs),
      periodHours: row.periodHours ?? null,
    }));
  }
  if (type === 'devin') {
    return (quota as DevinQuotaState).windows.map((row) => ({
      id: row.id,
      label: row.label ?? t(`devin_quota.${row.id}`),
      remaining: percent(row.remainingPercent),
      resetAtMs: instant(row.resetAtMs),
      periodHours: row.periodHours,
    }));
  }
  if (type === 'meta') {
    return ((quota as MetaQuotaState).data?.windows ?? []).map((row) => ({
      id: row.id,
      label: t(`meta_quota.${row.id}`),
      remaining: remaining(row.usedPercent),
      resetAtMs: instant(row.resetAt === undefined ? null : row.resetAt * 1000),
      periodHours: row.id === 'weekly' ? 168 : (row.durationMinutes ?? 0) / 60,
    }));
  }
  const billing = (quota as XaiQuotaState).billing;
  // Monthly spend caps and on-demand balances are not weekly quota capacity.
  if (!billing || billing.periodType !== 'weekly') return [];
  return [
    {
      id: 'weekly',
      label: t('quota_management.ledger_weekly'),
      remaining: remaining(billing.usagePercent),
      resetAtMs: instant(billing.resetAtMs),
      periodHours: billing.periodHours ?? 168,
    },
  ];
}

export function maskQuotaEmail(name: string): string {
  return name.replace(
    /([\p{L}\p{N}._%+-]+)@([\p{L}\p{N}.-]+)/gu,
    (_match, local: string, domain: string) => {
      const prefix = local.match(/^(claude|codex|kimi|xai|antigravity|devin|meta)-/i)?.[0] ?? '';
      const account = local.slice(prefix.length);
      const extension = domain.endsWith('.json') ? '.json' : '';
      return `${prefix}${account.slice(0, 1)}•••@${domain.slice(0, 1)}•••${extension}`;
    }
  );
}
