import { afterEach, describe, expect, test } from 'bun:test';
import i18n from '@/i18n';
import { withAntigravityHistory } from '@/features/quota/providers/antigravity/history';
import { antigravityReadings } from '@/features/quota/providers/antigravity/readings';
import { buildPools, recordedResets, recordedSeries } from '@/features/quota/pool/poolModel';
import { useQuotaStore } from '@/stores/useQuotaStore';
import type { AntigravityQuotaState } from '@/types';
import { buildAntigravityQuotaGroups } from '@/utils/quota';
import { HOUR_MS } from '@/utils/time/durations';

const now = Date.UTC(2026, 11, 20, 10);
const reset = now + 2 * HOUR_MS;
const t = i18n.getFixedT('en');

const reading = (gemini: number, resetAt = reset): AntigravityQuotaState => ({
  status: 'success',
  groups: buildAntigravityQuotaGroups({
    groups: ['Gemini Models', 'Claude and GPT models'].map((displayName, index) => ({
      displayName,
      buckets: [
        {
          window: '5h',
          remainingFraction: index === 0 ? gemini : 0,
          resetTime: new Date(resetAt).toISOString(),
        },
        { window: 'weekly', remainingFraction: 0.4 },
      ],
    })),
  }),
});

const poolsOf = (quota: AntigravityQuotaState | undefined) => {
  const readings = antigravityReadings('ag', 'ag.json', quota, t);
  const history = { series: readings?.series ?? [] };
  return buildPools({
    status: { accounts: readings ? [readings.account] : [], groupOrder: [] },
    history,
    recent: history,
    weightOf: () => 1,
  });
};

describe('manual Antigravity readings', () => {
  afterEach(() => useQuotaStore.getState().clearQuotaCache());

  test('chart each model group and window with its own amount and reset', () => {
    const quota = withAntigravityHistory(
      undefined,
      { ...reading(0.75), serverTimeOffsetMs: HOUR_MS },
      now
    );
    expect(
      poolsOf(quota).map(({ id, windowLabel, accounts: [account] }) => [
        id,
        windowLabel,
        account.remaining,
        account.resetAt,
      ])
    ).toEqual([
      ['Gemini:7d', 'Weekly', 40, null],
      // The reset is moved from the server's clock to this one.
      ['Gemini:5h', '5-hour', 75, reset - HOUR_MS],
      ['Claude / GPT:7d', 'Weekly', 40, null],
      ['Claude / GPT:5h', '5-hour', 0, reset - HOUR_MS],
    ]);
  });

  test('keep the recorded line through a refresh, a failure and a refill', () => {
    const first = withAntigravityHistory(undefined, reading(0.75), now - 2 * HOUR_MS);
    const loading = withAntigravityHistory(first, { status: 'loading', groups: [] }, now - 2);
    const failed = withAntigravityHistory(loading, { status: 'error', groups: [] }, now - 1);
    expect(failed.status).toBe('error');
    expect(poolsOf(failed)).toEqual(poolsOf(first));

    const spent = withAntigravityHistory(failed, reading(0.5), now - HOUR_MS);
    const refilled = withAntigravityHistory(spent, reading(1, now + 5 * HOUR_MS), now);
    const gemini = poolsOf(refilled)[1];
    expect(
      recordedSeries(gemini, now - 2 * HOUR_MS, now, HOUR_MS).map(({ value }) => value)
    ).toEqual([75, 50, 100]);
    expect(recordedResets(gemini, now - 3 * HOUR_MS, now)).toEqual([{ at: now, gain: 50 }]);
  });

  test('leave an unread account and an unknown amount off the charts', () => {
    expect(poolsOf(undefined)).toEqual([]);
    expect(poolsOf({ status: 'loading', groups: [] })).toEqual([]);
    const quota = reading(0.75);
    quota.groups[0].buckets[0].remainingFraction = Number.NaN;
    expect(poolsOf(withAntigravityHistory(undefined, quota, now)).map(({ id }) => id)).toEqual([
      'Gemini:7d',
      'Claude / GPT:7d',
      'Claude / GPT:5h',
    ]);
  });

  test('unrelated refreshes leave the history alone and cache invalidation removes it', () => {
    const { setAntigravityQuota, clearQuotaCache } = useQuotaStore.getState();
    setAntigravityQuota({ a: reading(1) });
    const first = useQuotaStore.getState().antigravityQuota.a;
    setAntigravityQuota((prev) => ({ ...prev, b: reading(0.8) }));
    expect(useQuotaStore.getState().antigravityQuota.a).toBe(first);
    clearQuotaCache(['a']);
    expect(useQuotaStore.getState().antigravityQuota.a).toBeUndefined();
    expect(useQuotaStore.getState().antigravityQuota.b.history?.size).toBe(4);
    clearQuotaCache();
    expect(useQuotaStore.getState().antigravityQuota).toEqual({});
  });
});
