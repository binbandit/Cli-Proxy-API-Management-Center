import { describe, expect, spyOn, test } from 'bun:test';
import i18n from '@/i18n';
import { antigravityReadings } from '@/features/quota/providers/antigravity/readings';
import {
  buildPools,
  burnRates,
  recordedResets,
  recordedSeries,
} from '@/features/quota/pool/poolModel';
import { antigravityUsageApi, normalizeAntigravityUsage } from '@/services/api/antigravityUsage';
import { apiClient } from '@/services/api/client';
import { HOUR_MS } from '@/utils/time/durations';

const now = Date.UTC(2026, 11, 20, 10);
const reset = now + 2 * HOUR_MS;
const t = i18n.getFixedT('en');
const seconds = (ms: number) => ms / 1000;

/** An answer of the proxy; the Gemini 5-hour amounts are given as [hours ago, percent]. */
const answer = (gemini: [hoursAgo: number, remaining: number][]) => {
  const latest = [{ at: seconds(now), remaining: 40 }];
  const windows = (group: string, readings: { at: number; remaining: number }[]) => [
    {
      group,
      id: `${group}-5h`,
      label: 'Five Hour Limit',
      length: '5h',
      reset_at: seconds(reset),
      readings,
    },
    {
      group,
      id: `${group}-weekly`,
      label: 'Weekly Limit',
      length: 'weekly',
      reset_at: 0,
      readings: latest,
    },
  ];
  return {
    accounts: [
      {
        auth_index: 'ag',
        plan: 'g1-pro-tier',
        error: '',
        observed_at: seconds(now),
        windows: [
          ...windows(
            'Gemini Models',
            gemini.map(([hours, remaining]) => ({ at: seconds(now - hours * HOUR_MS), remaining }))
          ),
          ...windows('Claude and GPT Models', latest),
        ],
      },
    ],
  };
};

const file = { name: 'antigravity-someone@example.com.json', email: 'someone@example.com' };
const recordingOf = (raw: unknown) =>
  antigravityReadings(normalizeAntigravityUsage(raw)[0], file, t);
const poolsOf = (raw: unknown) => {
  const recording = recordingOf(raw);
  const history = { series: recording?.series ?? [] };
  return buildPools({
    status: { accounts: recording ? [recording.account] : [], groupOrder: [] },
    history,
    recent: history,
    weightOf: () => 1,
  });
};

describe('Antigravity usage recorded by the proxy', () => {
  test('charts each model group and window with its own amount and reset', () => {
    expect(
      poolsOf(answer([[0, 75]])).map(({ id, windowLabel, accounts: [account] }) => [
        id,
        windowLabel,
        account.remaining,
        account.resetAt,
        account.plan,
      ])
    ).toEqual([
      ['Gemini:7d', 'Weekly', 40, null, 'Pro'],
      ['Gemini:5h', '5-hour', 75, reset, 'Pro'],
      ['Claude / GPT:7d', 'Weekly', 40, null, 'Pro'],
      ['Claude / GPT:5h', '5-hour', 40, reset, 'Pro'],
    ]);
  });

  test('draws the use over time, its rate and the refill between readings', () => {
    const gemini = poolsOf(
      answer([
        [3, 80],
        [2, 70],
        [1, 50],
        [0, 100],
      ])
    )[1];
    expect(
      recordedSeries(gemini, now - 3 * HOUR_MS, now, HOUR_MS).map(({ value }) => value)
    ).toEqual([80, 70, 50, 100]);
    expect(burnRates(gemini, 3 * HOUR_MS, now).pool).toBeCloseTo(10);
    expect(recordedResets(gemini, now - 3 * HOUR_MS, now)).toEqual([{ at: now, gain: 50 }]);
  });

  test('names the account without showing its email', () => {
    const account = recordingOf(answer([[0, 75]]))?.account;
    expect(account?.title).toBe('s•••@e•••');
    expect(account?.email).toBe('someone@example.com');
  });

  test('has no chart before the first amount and drops malformed readings', () => {
    const denied = { auth_index: 'ag', error: 'Verify your account', observed_at: 0, windows: [] };
    expect(recordingOf({ accounts: [denied] })).toBeNull();

    const [{ windows }] = normalizeAntigravityUsage({
      accounts: [
        {
          auth_index: 'ag',
          windows: [
            { id: 'a', readings: [{ at: 20, remaining: 5 }, { at: 10, remaining: 9 }, { at: 30 }] },
            { id: 'b', readings: null },
          ],
        },
      ],
    });
    expect(windows.map(({ readings }) => readings)).toEqual([
      [
        { at: 10_000, remaining: 9 },
        { at: 20_000, remaining: 5 },
      ],
      [],
    ]);
  });
});

test('a proxy that does not record usage is told apart from one that cannot be reached', async () => {
  const get = spyOn(apiClient, 'get');
  try {
    get.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
    expect(await antigravityUsageApi.recorded()).toBeNull();
    get.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 502 }));
    await expect(antigravityUsageApi.recorded()).rejects.toThrow('offline');
  } finally {
    get.mockRestore();
  }
});
