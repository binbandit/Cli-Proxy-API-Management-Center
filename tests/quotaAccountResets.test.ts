import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { apiCallApi, type ApiCallRequest } from '@/services/api/apiCall';
import { apiClient } from '@/services/api/client';
import {
  anthropicResetKind,
  parseAnthropicResetGrantStatus,
} from '@/services/api/claudeResetGrants';
import { resetBuckets } from '@/features/quota/resets/accountResets';
import { loadAccountResets, useAccountResetsStore } from '@/features/quota/resets/useAccountResets';

const DAY = 86_400_000;
const now = Date.parse('2026-11-30T00:00:00Z');
const at = (ms: number) => new Date(ms).toISOString();

const parseGrants = (grants: Record<string, unknown>[]) =>
  parseAnthropicResetGrantStatus({
    eligible: true,
    grants: grants.map((grant, index) => ({
      id: `g${index}`,
      resets_total: 3,
      resets_left: 1,
      ...grant,
    })),
  })!;

describe('Claude reset kinds', () => {
  const kindOf = (grant: Record<string, unknown>) =>
    anthropicResetKind(parseGrants([grant]).grants[0]);

  test('follow Claude Code: Fable flag, then stated type, then cleared windows', () => {
    expect(kindOf({ gives_back_weekly: true, type: 'full', clears: ['five_hour'] })).toBe('fable');
    expect(kindOf({ type: 'session', clears: ['seven_day'] })).toBe('session');
    expect(kindOf({ clears: ['five_hour'] })).toBe('session');
    expect(kindOf({ clears: ['seven_day', 'seven_day_opus'] })).toBe('weekly');
    expect(kindOf({ clears: ['five_hour', 'seven_day'] })).toBe('full');
    expect(kindOf({})).toBe('full');
  });

  test('odd display fields fall back instead of rejecting the grant', () => {
    const [grant] = parseGrants([{ type: 'mystery', gives_back_weekly: 'yes' }]).grants;
    expect(grant).toMatchObject({ type: null, givesBackWeekly: false });
    expect(
      parseGrants([{ clears: ['seven_day_omelette', 'new_window'] }]).grants[0].clears
    ).toEqual(['seven_day_omelette']);
  });
});

describe('reset buckets', () => {
  test('sum spendable Claude grants per kind with the soonest expiry', () => {
    const status = parseGrants([
      { type: 'full', resets_left: 2, ends_at: at(now + 9 * DAY), label: 'Promo' },
      { type: 'full', resets_left: 1, ends_at: at(now + 2 * DAY) },
      { gives_back_weekly: true, resets_left: 1 },
      { type: 'weekly', resets_left: 1, paused: true },
      { type: 'session', resets_left: 0 },
      { type: 'session', resets_left: 1, ends_at: at(now - 1) },
    ]);
    expect(resetBuckets({ provider: 'claude', status }, now)).toEqual([
      { kind: 'full', count: 3, expiresAt: now + 2 * DAY, labels: ['Promo'] },
      { kind: 'fable', count: 1, expiresAt: null, labels: [] },
    ]);
  });

  test('count Codex credits by the stated total and ignore expired details', () => {
    const credit = (expiresAt: number) => ({
      id: 'c',
      status: 'available',
      grantedAt: '',
      expiresAt: at(expiresAt),
    });
    const credits = {
      availableCount: 2,
      applicableAvailableCount: 2,
      credits: [credit(now - DAY), credit(now + 6 * DAY)],
      invalidPayload: false,
    };
    expect(resetBuckets({ provider: 'codex', credits }, now)).toEqual([
      { kind: 'codex', count: 2, expiresAt: now + 6 * DAY, labels: [] },
    ]);
    expect(
      resetBuckets({ provider: 'codex', credits: { ...credits, availableCount: 0 } }, now)
    ).toEqual([]);
  });
});

describe('account reset reads', () => {
  const originalRequest = apiCallApi.request;
  afterEach(() => {
    apiCallApi.request = originalRequest;
  });

  const file = (type: 'claude' | 'codex', index: string) => ({
    name: `${type}-${index}.json`,
    type,
    auth_index: index,
  });
  const targets = [
    { provider: 'claude' as const, file: file('claude', 'a') },
    { provider: 'claude' as const, file: file('claude', 'b') },
    { provider: 'codex' as const, file: file('codex', 'c') },
  ];
  // Reads settle through promise callbacks only, so one macrotask flushes them.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const entries = () => useAccountResetsStore.getState().entries;
  const kinds = (index: string) => {
    const source = entries()[index]?.source;
    return source ? resetBuckets(source, Date.now()).map((b) => `${b.count} ${b.kind}`) : null;
  };

  test('read each account once, keep answers through a rate limit, and reset per connection', async () => {
    const reads: ApiCallRequest[] = [];
    let status = 200;
    apiCallApi.request = async (request) => {
      reads.push(request);
      if (status !== 200) return { statusCode: status, body: null, bodyText: '', header: {} };
      const body = request.url.includes('chatgpt.com')
        ? { available_count: 1, credits: [] }
        : {
            cedar_ember: {
              eligible: true,
              grants:
                request.authIndex === 'a'
                  ? [
                      { id: 'f', resets_total: 1, resets_left: 1, gives_back_weekly: true },
                      { id: 'w', resets_total: 2, resets_left: 2, type: 'full' },
                    ]
                  : [],
            },
          };
      return { statusCode: 200, body, bodyText: '', header: {} };
    };

    const revision = spyOn(apiClient, 'getConnectionRevision').mockReturnValue(1);
    try {
      loadAccountResets(targets);
      loadAccountResets(targets);
      await settle();
      expect(reads.map((read) => read.authIndex)).toEqual(['a', 'b', 'c']);
      expect(reads[0].url).toContain('cedar_ember=1');
      expect(kinds('a')).toEqual(['2 full', '1 fable']);
      expect(kinds('b')).toEqual([]);
      expect(kinds('c')).toEqual(['1 codex']);

      // A forced read that is rate limited keeps the earlier answer and says why.
      status = 429;
      loadAccountResets(targets.slice(0, 1), 0);
      await settle();
      expect(reads).toHaveLength(4);
      expect(entries().a).toMatchObject({ loading: false, error: 'rate_limited' });
      expect(kinds('a')).toEqual(['2 full', '1 fable']);

      // A new connection drops the old answers and reads again.
      revision.mockReturnValue(2);
      loadAccountResets(targets);
      await settle();
      expect(reads).toHaveLength(7);
      expect(kinds('a')).toBeNull();
      expect(entries().c).toMatchObject({ source: null, error: 'rate_limited' });
    } finally {
      revision.mockRestore();
    }
  });
});
