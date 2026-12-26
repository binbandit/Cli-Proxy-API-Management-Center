import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '@/i18n';
import { PoolCard } from '@/features/quota/pool/PoolCard';
import type { Pool } from '@/features/quota/pool/poolModel';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const now = Date.UTC(2026, 11, 26, 12);
const PERIOD_MS = 5 * HOUR_MS;

/** A 5-hour window that has drained by 10% an hour and refilled on time for ten days. */
const samples = Array.from({ length: 240 }, (_, index) => ({
  at: now - (240 - index) * HOUR_MS,
  remaining: 100 - (index % 5) * 10,
}));

const fiveHourPool: Pool = {
  id: 'Gemini:5h',
  sourceLabel: 'Gemini',
  provider: 'antigravity',
  kind: '5h',
  windowLabel: '5h',
  periodMs: PERIOD_MS,
  accounts: [
    {
      authIndex: 'a',
      title: 'a',
      email: '',
      plan: 'Ultra',
      weight: 1,
      remaining: 60,
      resetAt: now + HOUR_MS,
      observedAt: now,
      error: '',
      samples,
      recentSamples: [],
    },
  ],
};

const render = async (atToday: boolean) => {
  await i18n.changeLanguage('en');
  const viewStart = Date.UTC(2026, 11, atToday ? 23 : 9);
  return renderToStaticMarkup(
    createElement(PoolCard, {
      pool: fiveHourPool,
      providerType: 'antigravity',
      settings: {
        metric: 'remaining',
        burnSpanMs: 3 * HOUR_MS,
        future: 'recent',
        viewStart,
        viewEnd: viewStart + 14 * DAY_MS,
        now,
        atToday,
      },
      resolvedTheme: 'dark',
      planBadges: [],
      accountName: (name) => name,
    })
  );
};

describe('5-hour pool charts', () => {
  test('show the hours around now, with each refill labelled', async () => {
    const markup = await render(true);
    expect(markup).toMatch(/>6\sPM</);
    expect(markup).toContain('>Sat 26<');
    expect(markup).not.toContain('>Thu 24<');
    expect(markup).toMatch(/>\+\d+%</);
  });

  test('show the chosen two weeks, without a label on every refill, in the past', async () => {
    const markup = await render(false);
    expect(markup).toContain('>Fri 18<');
    expect(markup).not.toMatch(/>\+\d+%</);
  });
});
