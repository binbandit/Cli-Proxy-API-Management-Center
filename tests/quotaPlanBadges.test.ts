import { describe, expect, test } from 'bun:test';
import i18n from '@/i18n';
import { accountPlanBadge, uniquePlanBadges } from '@/features/quota/plans/accountPlan';
import type { QuotaCardState } from '@/features/quota/providers';
import type { QuotaPageProvider } from '@/features/quota/constants';
import type { AuthFileItem } from '@/types';

const t = i18n.getFixedT('en');
const badge = (
  type: QuotaPageProvider,
  recorded = '',
  extra: Record<string, unknown> = {},
  quota?: Record<string, unknown>
) =>
  accountPlanBadge(
    { type, file: { name: `${type}.json`, ...extra } as AuthFileItem },
    recorded,
    quota && ({ status: 'success', ...quota } as QuotaCardState),
    t
  );

describe('plan badges', () => {
  test('name the ChatGPT plan from the recording, a fetched quota or the credential', () => {
    expect(badge('codex', 'Pro $200')).toEqual({ label: 'ChatGPT Pro 200', tier: 'elite' });
    expect(badge('codex', 'Pro $100')).toEqual({ label: 'ChatGPT Pro 100', tier: 'premium' });
    expect(badge('codex', 'Plus')).toEqual({ label: 'ChatGPT Plus', tier: 'plain' });
    expect(badge('codex', '', { id_token: { plan_type: 'plus' } }, { planType: 'pro' })).toEqual({
      label: 'ChatGPT Pro 200',
      tier: 'elite',
    });
    expect(badge('codex', '', { id_token: { plan_type: 'plus' } })).toEqual({
      label: 'ChatGPT Plus',
      tier: 'plain',
    });
  });

  test('name Claude and Antigravity plans', () => {
    expect(badge('claude', 'Max 20x')).toEqual({ label: 'Max 20x', tier: 'premium' });
    expect(
      badge('claude', '', {
        organization_type: 'claude_max',
        rate_limit_tier: 'default_claude_max_5x',
      })
    ).toEqual({ label: 'Max 5x', tier: 'premium' });
    expect(badge('claude', '', {}, { planType: 'plan_pro' })).toEqual({
      label: 'Pro',
      tier: 'plain',
    });
    expect(badge('antigravity', 'Ultra')).toEqual({ label: 'Ultra', tier: 'premium' });
    expect(badge('antigravity', '', {}, { subscription: { plan: 'ultra' } })).toEqual({
      label: 'Ultra',
      tier: 'premium',
    });
  });

  test('stay away when nobody reported a plan, and appear once per plan in a pool', () => {
    expect(badge('codex')).toBeNull();
    expect(badge('claude')).toBeNull();
    expect(badge('antigravity')).toBeNull();
    const pro = badge('claude', 'Pro');
    expect(uniquePlanBadges([pro, null, badge('claude', 'Max 5x'), pro])).toEqual([
      { label: 'Pro', tier: 'plain' },
      { label: 'Max 5x', tier: 'premium' },
    ]);
  });
});
