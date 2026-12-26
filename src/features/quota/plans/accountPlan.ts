/**
 * Plan badges for the chart headings, from what is already known: Lamplighter's record first,
 * then a quota the user fetched, then the credential itself. A plan nobody reported has no
 * badge. No request is made for them.
 */

import type { TFunction } from 'i18next';
import type {
  AntigravityQuotaState,
  AuthFileItem,
  ClaudeQuotaState,
  CodexQuotaState,
} from '@/types';
import {
  normalizeStringValue,
  resolveCodexPlanType,
  resolvePlanTier,
  type CodexPlanTier,
} from '@/utils/quota';
import type { QuotaFileEntry } from '../logic';
import type { QuotaCardState } from '../providers';
import { antigravityPlanLabel } from '../providers/antigravity/labels';
import { codexPlanLabel } from '../providers/codex/plan';

export interface PlanBadge {
  label: string;
  tier: CodexPlanTier;
}

/** "claude_max" with rate limit tier "default_claude_max_20x" -> "Max 20x". */
function claudeFilePlan(file: AuthFileItem): string | null {
  const kind = normalizeStringValue(file.organization_type)?.toLowerCase();
  if (!kind?.startsWith('claude_')) return null;
  const name = kind.slice('claude_'.length);
  const multiple = normalizeStringValue(file.rate_limit_tier)?.match(/max_(\d+x)/i)?.[1];
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  return name === 'max' && multiple ? `${label} ${multiple}` : label;
}

function codexBadge(
  recorded: string,
  quota: CodexQuotaState | undefined,
  file: AuthFileItem,
  t: TFunction
): PlanBadge | null {
  // Lamplighter writes "Pro $200" where this dashboard says "Pro 200".
  const named = recorded.replace('$', '');
  if (named) {
    const tier = /^Pro (?:200|500)$/.test(named)
      ? 'elite'
      : /^(?:Pro \d|Business Premium)/.test(named)
        ? 'premium'
        : 'plain';
    return { label: `ChatGPT ${named}`, tier };
  }
  const planType = quota?.planType ?? resolveCodexPlanType(file);
  const label = codexPlanLabel(planType, t);
  return label ? { label: `ChatGPT ${label}`, tier: resolvePlanTier(planType) } : null;
}

export function accountPlanBadge(
  entry: QuotaFileEntry,
  recorded: string,
  quota: QuotaCardState | undefined,
  t: TFunction
): PlanBadge | null {
  if (entry.type === 'codex') {
    return codexBadge(recorded, quota as CodexQuotaState | undefined, entry.file, t);
  }
  let label: string | null = recorded || null;
  if (entry.type === 'claude' && !label) {
    const fetched = (quota as ClaudeQuotaState | undefined)?.planType;
    label = claudeFilePlan(entry.file) ?? (fetched ? t(`claude_quota.${fetched}`) : null);
  } else if (entry.type === 'antigravity' && !label) {
    label = antigravityPlanLabel((quota as AntigravityQuotaState | undefined)?.subscription, t);
  }
  return label ? { label, tier: /^(?:Max|Ultra)\b/i.test(label) ? 'premium' : 'plain' } : null;
}

/** One badge per plan in a pool, in account order. */
export const uniquePlanBadges = (badges: readonly (PlanBadge | null)[]): PlanBadge[] => [
  ...new Map(badges.flatMap((badge) => (badge ? [[badge.label, badge] as const] : []))).values(),
];
