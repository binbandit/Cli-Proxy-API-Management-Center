import { afterEach, describe, expect, test } from 'bun:test';
import i18n from '@/i18n';
import { withAntigravityHistory } from '@/features/quota/providers/antigravity/history';
import { ledgerWindows } from '@/features/quota/quotaLedgerModel';
import { useQuotaStore } from '@/stores/useQuotaStore';
import type { AntigravityQuotaState } from '@/types';
import { HOUR_MS } from '@/utils/time/durations';

const now = Date.UTC(2026, 11, 20, 10);
const reading = (remainingFraction: number, resetAtMs = now + HOUR_MS): AntigravityQuotaState => ({
  status: 'success',
  groups: ['gemini', 'claude-gpt'].map((id) => ({
    id,
    label: id,
    buckets: [
      {
        id: '5h',
        label: '5h',
        remainingFraction: id === 'gemini' ? remainingFraction : 0,
        periodHours: 5,
        resetAtMs,
      },
    ],
  })),
});

describe('manual Antigravity burndown', () => {
  afterEach(() => useQuotaStore.getState().clearQuotaCache());

  test('keeps independent model readings across loading and failed requests, then starts a new cycle', () => {
    const first = withAntigravityHistory(undefined, reading(0.75), now - HOUR_MS);
    const loading = withAntigravityHistory(first, { status: 'loading', groups: [] }, now - 2);
    const failed = withAntigravityHistory(loading, { status: 'error', groups: [] }, now - 1);
    const latest = withAntigravityHistory(failed, reading(0.5), now);
    expect(latest.history?.get('gemini:5h')).toEqual([
      { at: now - HOUR_MS, remaining: 75 },
      { at: now, remaining: 50 },
    ]);
    expect(latest.history?.get('claude-gpt:5h')?.map((p) => p.remaining)).toEqual([0, 0]);
    const reset = withAntigravityHistory(latest, reading(1, now + 6 * HOUR_MS), now + HOUR_MS);
    expect(reset.history?.get('gemini:5h')).toEqual([{ at: now + HOUR_MS, remaining: 100 }]);
  });

  test('exposes the same clock to the manual chart and its reset countdown', () => {
    const quota = withAntigravityHistory(
      undefined,
      { ...reading(0.3, now + 2 * HOUR_MS), serverTimeOffsetMs: HOUR_MS },
      now
    );
    const [window] = ledgerWindows('antigravity', quota, i18n.t);
    expect(window.resetAtMs).toBe(now + HOUR_MS);
    expect(window.readings).toEqual([{ at: now, value: 30 }]);
    expect(ledgerWindows('antigravity', quota, i18n.t, 'gemini')[0].readings).toBeUndefined();
  });

  test('unrelated refreshes leave the history alone and cache invalidation removes it', () => {
    const { setAntigravityQuota, clearQuotaCache } = useQuotaStore.getState();
    setAntigravityQuota({ a: reading(1) });
    const first = useQuotaStore.getState().antigravityQuota.a;
    setAntigravityQuota((prev) => ({ ...prev, b: reading(0.8) }));
    expect(useQuotaStore.getState().antigravityQuota.a).toBe(first);
    clearQuotaCache(['a']);
    expect(useQuotaStore.getState().antigravityQuota.a).toBeUndefined();
    expect(useQuotaStore.getState().antigravityQuota.b.history?.size).toBe(2);
    clearQuotaCache();
    expect(useQuotaStore.getState().antigravityQuota).toEqual({});
  });
});
