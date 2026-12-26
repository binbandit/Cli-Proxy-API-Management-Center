import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '@/i18n';
import { higgsfieldPool } from '@/features/quota/higgsfield/creditPool';
import { PoolCard } from '@/features/quota/pool/PoolCard';
import { burnRates, projectPool } from '@/features/quota/pool/poolModel';
import { normalizeHiggsfieldCredits } from '@/services/api/higgsfield';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const now = Date.UTC(2026, 11, 26, 12);
const credits = (balances: [hoursAgo: number, credits: number][]) =>
  normalizeHiggsfieldCredits({
    installed: true,
    plan: 'plus',
    error: '',
    readings: balances.map(([hours, value]) => ({
      at: (now - hours * HOUR_MS) / 1000,
      credits: value,
    })),
  });

const render = async (balances: [number, number][]) => {
  await i18n.changeLanguage('en');
  const pool = higgsfieldPool(credits(balances));
  if (!pool) throw new Error('no pool');
  return renderToStaticMarkup(
    createElement(PoolCard, {
      pool,
      providerType: 'higgsfield',
      settings: {
        metric: 'remaining',
        burnSpanMs: 3 * HOUR_MS,
        future: 'typical',
        viewStart: now - 3 * DAY_MS,
        viewEnd: now + 11 * DAY_MS,
        now,
        atToday: true,
      },
      resolvedTheme: 'dark',
      planBadges: [{ label: 'Plus', tier: 'plain' }],
      accountName: (name) => name,
    })
  );
};

describe('Higgsfield credits', () => {
  test('keep real balances above 100 and drop malformed readings', () => {
    expect(
      normalizeHiggsfieldCredits({
        installed: true,
        plan: 'plus',
        readings: [{ at: 20, credits: 1156.75 }, { at: 10, credits: 1200 }, { at: 30 }, null],
      })
    ).toEqual({
      installed: true,
      plan: 'plus',
      error: '',
      readings: [
        { at: 10_000, remaining: 1200 },
        { at: 20_000, remaining: 1156.75 },
      ],
    });
  });

  test('have no chart before the first reading', () => {
    expect(higgsfieldPool(null)).toBeNull();
    expect(higgsfieldPool(credits([]))).toBeNull();
  });

  test('project the observed burn to zero without assuming a refill', () => {
    const pool = higgsfieldPool(
      credits([
        [10, 300],
        [0, 200],
      ])
    )!;
    const { byAccount } = burnRates(pool, DAY_MS, now);
    expect(byAccount.get('higgsfield')).toBeCloseTo(10);
    const projection = projectPool(pool, {
      now,
      horizon: now + 14 * DAY_MS,
      stepMs: HOUR_MS,
      shares: byAccount,
    });
    expect(projection.poolEmpty).toBeCloseTo(now + 20 * HOUR_MS, -3);
    expect(projection.resets).toEqual([]);
  });

  test('show the exact balance in credits, and no forecast from a single reading', async () => {
    const single = await render([[0, 1156.75]]);
    expect(single).toContain('1,156.75');
    expect(single).toContain('credits left');
    expect(single).toContain('Not reported');
    expect(single).toContain('Next refill');
    // No text on the card reads as a percentage.
    expect(single).not.toMatch(/>[^<]*%/);
    expect(single).not.toContain('Not by');

    const history = await render([
      [48, 1500],
      [24, 1300],
      [0, 1156.75],
    ]);
    expect(history).toMatch(/Empty \w+/);
    // The axis fits the balances; credits have no full mark.
    expect(history).toContain('>2,000<');
  });
});
