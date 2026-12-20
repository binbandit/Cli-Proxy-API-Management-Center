import { describe, expect, test } from 'bun:test';
import type { TFunction } from 'i18next';
import type { AntigravityQuotaState, ClaudeQuotaState } from '@/types';
import { ledgerWindows, maskQuotaEmail } from '@/features/quota/quotaLedgerModel';
import { buildAntigravityQuotaGroups } from '@/utils/quota/builders';

const t = ((key: string) => key) as TFunction;

describe('quota ledger reporting', () => {
  test('remaining quota is available without a reset timestamp', () => {
    const quota: ClaudeQuotaState = {
      status: 'success',
      windows: [{ id: 'seven_day', label: 'Weekly', usedPercent: 42, resetLabel: '' }],
    };
    expect(ledgerWindows('claude', quota, t)[0]).toMatchObject({ remaining: 58, resetAtMs: null });
    expect(
      ledgerWindows('claude', { ...quota, status: 'error', stale: true }, t)[0].remaining
    ).toBe(58);
    expect(
      ledgerWindows(
        'claude',
        { ...quota, windows: [{ ...quota.windows[0], usedPercent: NaN }] },
        t
      )[0].remaining
    ).toBeNull();
  });
  test('Antigravity refresh shows both groups standalone and only the active group in a pool', () => {
    const resetTime = '2026-12-20T12:00:00Z';
    const quota: AntigravityQuotaState = {
      status: 'success',
      groups: buildAntigravityQuotaGroups({
        groups: ['Gemini Models', 'Claude and GPT models'].map((displayName, index) => ({
          displayName,
          buckets: [
            { window: '5h', remainingFraction: index === 0 ? 0.85 : 0.15 },
            { window: 'weekly', remainingFraction: index === 0 ? 0.5 : 0, resetTime },
          ],
        })),
      }),
    };
    const all = ledgerWindows('antigravity', quota, t);
    expect(all.map((row) => row.label)).toEqual([
      'Gemini · quota_management.window_5h',
      'Gemini · quota_management.window_7d',
      'Claude / GPT · quota_management.window_5h',
      'Claude / GPT · quota_management.window_7d',
    ]);
    const gemini = ledgerWindows('antigravity', quota, t, 'Gemini');
    const claude = ledgerWindows('antigravity', quota, t, 'Claude / GPT');
    expect(gemini.map((row) => row.remaining)).toEqual([85, 50]);
    expect(claude.map((row) => row.remaining)).toEqual([15, 0]);
    expect(claude[1]).toMatchObject({
      label: 'quota_management.window_7d',
      resetAtMs: Date.parse(resetTime),
    });
  });

  test('unknown fractions and zero limits remain unknown', () => {
    expect(
      ledgerWindows(
        'antigravity',
        {
          status: 'success',
          groups: [
            { id: 'g', label: 'g', buckets: [{ id: 'b', label: 'b', remainingFraction: NaN }] },
          ],
        },
        t
      )[0].remaining
    ).toBeNull();
    expect(
      ledgerWindows(
        'kimi',
        { status: 'success', rows: [{ id: 'w', label: 'Weekly', used: 0, limit: 0 }] },
        t
      )[0].remaining
    ).toBeNull();
  });
  test('email masking covers filenames and identity labels without changing plain names', () => {
    expect(maskQuotaEmail('claude-taylor@studio.dev.json')).toBe('claude-t•••@s•••.json');
    expect(maskQuotaEmail('account.json · alex+work@example.com')).toBe('account.json · a•••@e•••');
    expect(maskQuotaEmail('service-account.json')).toBe('service-account.json');
  });
});
