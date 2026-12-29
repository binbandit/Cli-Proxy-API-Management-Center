import { useCallback, useMemo, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ResolvedTheme } from '@/types';
import { getAuthFileIcon, getTypeLabel } from '@/features/authFiles/constants';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/utils/time/durations';
import { TYPICAL_RATE_SPAN_MS, type FutureUsageId } from '../constants';
import { PoolChart, type ChartResetMark } from './PoolChart';
import {
  burnRates,
  poolCapacity,
  poolRemaining,
  projectPool,
  recordedDrain,
  recordedResets,
  recordedSeries,
  type ChartPoint,
  type Pool,
} from './poolModel';
import { PlanBadges } from '../plans/PlanBadges';
import type { PlanBadge } from '../plans/accountPlan';
import {
  formatCredits,
  formatDate,
  formatDuration,
  formatInstant,
  formatPoolPercent,
  formatRate,
  poolColor,
} from './poolFormat';
import styles from './PoolCard.module.scss';

export type PoolMetric = 'remaining' | 'drain';

export interface PoolViewSettings {
  metric: PoolMetric;
  burnSpanMs: number;
  future: FutureUsageId;
  viewStart: number;
  viewEnd: number;
  now: number;
  /** The page shows its default range around now, not an earlier or later one. */
  atToday: boolean;
}

interface PoolCardProps {
  pool: Pool;
  /** Dashboard provider type, for the icon and label. */
  providerType: string;
  settings: PoolViewSettings;
  resolvedTheme: ResolvedTheme;
  planBadges: readonly PlanBadge[];
  /** Freshness of the readings, or why the last read failed. */
  note?: ReactNode;
  /** Name shown for an account, such as its email or Lamplighter's short label. */
  accountName: (authIndex: string) => string;
  children?: ReactNode;
}

/** Projections run two weeks ahead, past the visible range, so stats look as far as resets do. */
const HORIZON_MS = 14 * DAY_MS;

/** View of a 5-hour window: most of the last day, and two refills ahead. */
const CLOSE_UP_BACK_MS = 18 * HOUR_MS;
const CLOSE_UP_AHEAD_MS = 10 * HOUR_MS;

/** Groups each provider reports by default: their pools take the provider's own name. */
const DEFAULT_GROUPS: Record<string, readonly string[]> = {
  claude: ['claude'],
  // Lamplighter before 0.7.5 says "ChatGPT".
  codex: ['gpt', 'chatgpt'],
  higgsfield: ['higgsfield'],
  kimi: ['kimi'],
  xai: ['grok'],
};

function chartStep(span: number) {
  const steps = [5, 10, 15, 30, 60].map((minutes) => minutes * MINUTE_MS);
  return steps.find((step) => span / step <= 1600) ?? 2 * 60 * MINUTE_MS;
}

/** Smallest round axis top that clears the highest value with some headroom. */
function axisTop(points: ChartPoint[]) {
  const peak = Math.max(0, ...points.map((point) => point.value)) * 1.1;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(peak, 0.5)));
  return ([1, 1.5, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= peak) ?? 10) * magnitude;
}

/** Pool value right after `at`: the higher of the readings that share the instant. */
function valueAfter(points: ChartPoint[], at: number): number {
  let value = 0;
  for (const point of points) {
    if (point.at < at) continue;
    if (point.at > at && value > 0) break;
    value = Math.max(value, point.value);
    if (point.at > at) break;
  }
  return value;
}

export function PoolCard({
  pool,
  providerType,
  settings,
  resolvedTheme,
  planBadges,
  note,
  accountName,
  children,
}: PoolCardProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const { metric, burnSpanMs, future, now } = settings;
  // Two weeks of a 5-hour window is dozens of refills on one line. Around now, look closer.
  const isShortWindow = pool.kind === '5h';
  const closeUp = isShortWindow && settings.atToday;
  const viewStart = closeUp ? now - CLOSE_UP_BACK_MS : settings.viewStart;
  const viewEnd = closeUp ? now + CLOSE_UP_AHEAD_MS : settings.viewEnd;
  const color = poolColor(pool.sourceLabel);
  const capacity = poolCapacity(pool);
  const remaining = poolRemaining(pool);
  const typeLabel = getTypeLabel(t, providerType);
  const isCredits = pool.unit === 'credits';
  const title = [
    typeLabel,
    DEFAULT_GROUPS[providerType]?.includes(pool.sourceLabel.toLowerCase())
      ? null
      : pool.sourceLabel,
    pool.windowLabel &&
      (pool.kind === 'other' ? pool.windowLabel : t(`quota_management.window_${pool.kind}`)),
  ]
    .filter(Boolean)
    .join(' · ');
  const formatAmount = useCallback(
    (value: number) => (isCredits ? formatCredits(value, locale) : formatPoolPercent(value)),
    [isCredits, locale]
  );
  const formatBurn = (value: number) =>
    isCredits
      ? t('quota_management.credits_rate', { value: formatCredits(value, locale) })
      : formatRate(value);

  const model = useMemo(() => {
    const step = chartStep(viewEnd - viewStart);
    const burn = burnRates(pool, burnSpanMs, now);
    const shares =
      future === 'recent'
        ? burn.byAccount
        : future === 'typical'
          ? burnRates(pool, TYPICAL_RATE_SPAN_MS, now).byAccount
          : new Map<string, number>();
    const projection = projectPool(pool, {
      now,
      horizon: Math.max(viewEnd, now + HORIZON_MS),
      stepMs: step,
      shares,
    });
    const recordFrom = Math.min(now, viewStart - step);
    const recorded = viewStart < now ? recordedSeries(pool, recordFrom, now, step) : [];
    // Without a measured rate there is nothing to project; only the current value is known.
    const rateKnown = future === 'idle' || shares.size > 0;
    const projected = rateKnown ? projection.points : projection.points.slice(0, 1);
    // A balance has no full mark, so its axis fits what the view shows.
    const top = isCredits
      ? axisTop([...recorded, ...projected].filter((point) => point.at >= recordFrom))
      : capacity;
    // Refunds of a few credits are not a refill.
    const minRise = isCredits ? top * 0.02 : undefined;
    const resets: ChartResetMark[] = [
      ...recordedResets(pool, recordFrom, now, minRise).map((mark) => ({
        ...mark,
        value: valueAfter(recorded, mark.at),
      })),
      ...projection.resets.map((mark) => ({
        ...mark,
        value: valueAfter(projection.points, mark.at),
      })),
    ];
    const drain =
      metric === 'drain' && viewStart < now
        ? recordedDrain(pool, recordFrom, now, step, burnSpanMs)
        : [];
    return { burn, projection, rateKnown, projected, recorded, resets, drain, top };
  }, [pool, isCredits, capacity, burnSpanMs, future, metric, now, viewStart, viewEnd]);

  const horizonLabel = formatDate(now + HORIZON_MS, locale);
  const notBy = t('quota_management.stat_not_by', { date: horizonLabel });
  const { burn, projection, rateKnown } = model;
  const upcoming = pool.accounts.flatMap(({ resetAt }) => resetAt ?? []).filter((at) => at > now);

  const weightNotes = [
    ...new Set(
      pool.accounts
        .filter((account) => account.weight !== 1)
        .map((account) =>
          t('quota_management.weight_note', {
            plan: account.plan || account.title,
            weight: Number(account.weight.toFixed(2)),
          })
        )
    ),
  ];

  const stats = [
    {
      label: t(
        isCredits ? 'quota_management.stat_credits_empty' : 'quota_management.stat_pool_empty'
      ),
      value:
        projection.poolEmpty === null
          ? rateKnown
            ? notBy
            : '—'
          : projection.poolEmpty <= now
            ? t('quota_management.stat_now')
            : formatInstant(projection.poolEmpty, now, locale),
    },
    ...(isCredits
      ? []
      : [
          {
            label: t('quota_management.stat_first_empty'),
            value: projection.firstEmpty ? (
              <>
                <span className={styles.who}>
                  {accountName(projection.firstEmpty.account.authIndex)}
                </span>
                {t('quota_management.stat_in', {
                  duration: formatDuration(projection.firstEmpty.at - now),
                })}
              </>
            ) : rateKnown ? (
              notBy
            ) : (
              '—'
            ),
          },
        ]),
    {
      label: t(
        isCredits ? 'quota_management.stat_next_refill' : 'quota_management.stat_next_reset'
      ),
      value: projection.nextReset
        ? `+${formatPoolPercent(projection.nextReset.gain)} ${formatInstant(projection.nextReset.at, now, locale)}`
        : upcoming.length > 0
          ? formatInstant(Math.min(...upcoming), now, locale)
          : t(
              isCredits ? 'quota_management.stat_refill_unknown' : 'quota_management.stat_no_reset'
            ),
    },
    {
      label: t('quota_management.stat_burn', {
        span: formatDuration(burnSpanMs).replace(' 0m', ''),
      }),
      value: burn.pool === null ? '—' : formatBurn(burn.pool),
    },
  ];

  const icon = getAuthFileIcon(providerType, resolvedTheme);
  const isDrain = metric === 'drain';
  const projectedDrain = rateKnown ? projection.drain : [];

  return (
    <section className={styles.card} style={{ '--pool-color': color } as CSSProperties}>
      <header className={styles.header}>
        {icon && <img className={styles.icon} src={icon} alt="" />}
        <h2 className={styles.title}>{title}</h2>
        <PlanBadges badges={planBadges} />
        {!isCredits && (
          <span className={styles.count}>
            {t('quota_management.pool_accounts', { count: pool.accounts.length })}
          </span>
        )}
        {note && <span className={styles.note}>{note}</span>}
      </header>

      <div className={styles.summary}>
        <div className={styles.headline}>
          <strong>
            {isCredits ? formatCredits(remaining, locale, 2) : formatAmount(remaining)}
          </strong>
          <span>
            {isCredits
              ? t('quota_management.credits_left')
              : t('quota_management.pool_of', { capacity: formatAmount(capacity) })}
          </span>
          {weightNotes.length > 0 && (
            <span className={styles.weights}>{weightNotes.join(' · ')}</span>
          )}
        </div>
        <dl className={styles.stats}>
          {stats.map((stat) => (
            <div key={stat.label} className={styles.stat}>
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <PoolChart
        color={color}
        max={isDrain ? axisTop([...model.drain, ...projectedDrain]) : model.top}
        viewStart={viewStart}
        viewEnd={viewEnd}
        now={now}
        recorded={isDrain ? model.drain : model.recorded}
        projected={isDrain ? projectedDrain : model.projected}
        // Over two weeks, 5-hour refills come too often to label.
        resets={isDrain || (isShortWindow && !closeUp) ? [] : model.resets}
        emptyAt={isDrain ? null : projection.poolEmpty}
        formatValue={isDrain ? formatBurn : formatAmount}
        describeValue={(value) =>
          isDrain
            ? t('quota_management.chart_used', { value: formatBurn(value) })
            : t('quota_management.chart_left', { value: formatAmount(value) })
        }
        ariaLabel={
          isCredits
            ? t('quota_management.credits_aria', { remaining: formatCredits(remaining, locale, 2) })
            : t('quota_management.chart_aria', {
                pool: title,
                remaining: formatAmount(remaining),
                capacity: formatAmount(capacity),
              })
        }
      />

      <footer className={styles.legend}>
        <span className={styles.legendTitle}>
          {t(
            isDrain
              ? 'quota_management.legend_drain'
              : isCredits
                ? 'quota_management.legend_credits'
                : 'quota_management.legend_pool'
          )}
        </span>
        <span className={styles.legendItem}>
          <i className={styles.swatchSolid} aria-hidden="true" />
          {t('quota_management.chart_recorded_label')}
        </span>
        <span className={styles.legendItem}>
          <i className={styles.swatchDashed} aria-hidden="true" />
          {t('quota_management.chart_projected_label')}
        </span>
      </footer>

      {children && <div className={styles.accounts}>{children}</div>}
    </section>
  );
}
