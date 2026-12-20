import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { QuotaWindowKind } from '@/types';
import { HOUR_MS, MINUTE_MS } from '@/utils/time/durations';
import { formatDuration, formatPoolPercent } from './poolFormat';
import type { ChartPoint } from './poolModel';
import styles from './QuotaBurndown.module.scss';

interface QuotaBurndownProps {
  label: string;
  recorded: ChartPoint[];
  projected?: ChartPoint[];
  capacity: number;
  period?: QuotaWindowKind;
  resetAt?: number | null;
  periodHours?: number | null;
}

export function QuotaBurndown({
  label,
  recorded,
  projected = [],
  capacity,
  period,
  resetAt,
  periodHours,
}: QuotaBurndownProps) {
  const { t } = useTranslation();
  const gradient = useId();
  if (!recorded.length || capacity <= 0) return null;
  const first = recorded[0];
  const current = recorded[recorded.length - 1];
  const forecast = projected[projected.length - 1];

  // With just one manual reading, compare it with an even spend over the known cycle.
  const duration = (periodHours ?? 0) * HOUR_MS;
  const left = (resetAt ?? 0) - current.at;
  const pace = recorded.length === 1 && left > 0 && left <= duration;
  const start = pace ? current.at + left - duration : first.at;
  const end = pace ? current.at + left : (forecast ?? current).at;
  const x = (at: number) => (start === end ? 234 : 22 + (212 * (at - start)) / (end - start));
  const y = (value: number) => 40 - (34 * value) / capacity;
  const point = ({ at, value }: ChartPoint) => `${x(at).toFixed(1)},${y(value).toFixed(1)}`;
  const line = recorded.map(point).join(' ');
  const dotted = pace ? '22,6 234,40' : projected.map(point).join(' ');

  const windowLabel =
    period === '5h' || period === '7d' ? t(`quota_management.window_${period}`) : '';
  const title = [t('quota_management.burndown'), windowLabel].filter(Boolean).join(' · ');
  const amount =
    recorded.length > 1
      ? `${formatPoolPercent(first.value)} → ${formatPoolPercent(current.value)}`
      : formatPoolPercent(current.value);
  let note = t('quota_management.burndown_first');
  if (forecast) {
    note = t('quota_management.burndown_at_reset', { value: formatPoolPercent(forecast.value) });
  } else if (pace) {
    note = t('quota_management.burndown_pace', {
      value: formatPoolPercent((capacity * left) / duration),
    });
  } else if (recorded.length > 1) {
    const elapsed = current.at - first.at;
    const span =
      elapsed < MINUTE_MS
        ? t('antigravity_quota.duration_less_than_minute')
        : formatDuration(elapsed);
    note = `${t('quota_management.chart_recorded_label')} · ${span}`;
  }

  return (
    <div className={styles.strip}>
      <div className={styles.meta} aria-hidden="true">
        <span>{title}</span>
        <strong>{amount}</strong>
        <small>{note}</small>
      </div>
      <svg
        className={styles.chart}
        viewBox="0 0 240 46"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label} · ${title} · ${amount} · ${note}`}
      >
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity={0.2} />
            <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d="M22 6 H234" stroke="var(--chart-grid)" strokeDasharray="2 2" />
        <path d="M22 40 H234" stroke="var(--chart-grid)" />
        <text x="18" y="9">
          {Math.round(capacity)}
        </text>
        <text x="18" y="43">
          0
        </text>
        {!pace && (
          <polygon points={`${x(start)},40 ${line} ${dotted} 234,40`} fill={`url(#${gradient})`} />
        )}
        <line x1={x(current.at)} x2={x(current.at)} y1="6" y2="40" stroke="var(--border-primary)" />
        <polyline strokeWidth={1.6} points={line} />
        {dotted && (
          <polyline strokeWidth={1.3} strokeDasharray="3 3" opacity={0.72} points={dotted} />
        )}
        <circle
          cx={x(current.at)}
          cy={y(current.value)}
          r={2.8}
          fill="var(--viz-success)"
          stroke="var(--bg-primary)"
          strokeWidth={1.2}
        />
      </svg>
    </div>
  );
}
