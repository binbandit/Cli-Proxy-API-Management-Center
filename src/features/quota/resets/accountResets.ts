/**
 * Banked resets of an account, grouped by what spending one gives back.
 *
 * Claude grants come in Claude Code's four kinds; Codex reset credits have a single kind.
 */

import {
  anthropicResetKind,
  type AnthropicResetGrantStatus,
  type AnthropicResetKind,
} from '@/services/api/claudeResetGrants';
import { parseIsoToMs, type CodexResetCreditsSummary } from '@/utils/quota';

/** Display order: the broadest reset first. */
export const RESET_KINDS = [
  'full',
  'weekly',
  'session',
  'fable',
  'codex',
] as const satisfies readonly (AnthropicResetKind | 'codex')[];
export type ResetKind = (typeof RESET_KINDS)[number];

export type AccountResetSource =
  | { provider: 'claude'; status: AnthropicResetGrantStatus }
  | { provider: 'codex'; credits: CodexResetCreditsSummary };

export interface ResetBucket {
  kind: ResetKind;
  count: number;
  /** Soonest expiry among the bucket's resets; null when none states one. */
  expiresAt: number | null;
  /** Names upstream gives the grants, such as a promotion. */
  labels: string[];
}

const soonest = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);

/** Resets that can still be spent, one bucket per kind, in display order. */
export function resetBuckets(source: AccountResetSource, now: number): ResetBucket[] {
  const buckets = new Map<ResetKind, ResetBucket>();
  const add = (kind: ResetKind, count: number, expiresAt: number | null, label = '') => {
    const bucket = buckets.get(kind) ?? { kind, count: 0, expiresAt: null, labels: [] };
    bucket.count += count;
    bucket.expiresAt = soonest(bucket.expiresAt, expiresAt);
    if (label && !bucket.labels.includes(label)) bucket.labels.push(label);
    buckets.set(kind, bucket);
  };

  if (source.provider === 'claude') {
    for (const grant of source.status.grants) {
      const endsAt = parseIsoToMs(grant.endsAt);
      if (grant.paused || grant.resetsLeft <= 0 || (endsAt !== null && endsAt <= now)) continue;
      add(anthropicResetKind(grant), grant.resetsLeft, endsAt, grant.label);
    }
  } else {
    const expiries = source.credits.credits
      .map((credit) => parseIsoToMs(credit.expiresAt))
      .filter((at): at is number => at !== null && at > now);
    const count = source.credits.availableCount ?? expiries.length;
    if (count > 0) add('codex', count, expiries.length ? Math.min(...expiries) : null);
  }

  return RESET_KINDS.flatMap((kind) => buckets.get(kind) ?? []);
}

export const resetTotal = (buckets: readonly ResetBucket[]) =>
  buckets.reduce((sum, bucket) => sum + bucket.count, 0);
