/**
 * Banked resets of every Claude and Codex account on the page, grouped by kind.
 *
 * Read-only: spending a reset stays in the account's details, behind its confirmation.
 */

import { useEffect, useMemo, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle } from '@/components/ui/icons';
import { Skeleton } from '@/components/ui/Skeleton';
import { useNow } from '@/hooks/useNow';
import type { AuthFileItem, ResolvedTheme } from '@/types';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { getAuthFileIcon } from '@/features/authFiles/constants';
import type { QuotaFileEntry } from '../logic';
import { formatDuration, poolColor } from '../pool/poolFormat';
import {
  resetBuckets,
  resetTotal,
  RESET_KINDS,
  type ResetBucket,
  type ResetKind,
} from './accountResets';
import { loadAccountResets, resetTargetOf, useAccountResetEntries } from './useAccountResets';
import styles from './ResetsPanel.module.scss';

/** Ties a kind to the pool it refills; kinds without a pool of their own stay neutral. */
const KIND_COLORS: Partial<Record<ResetKind, string>> = {
  full: poolColor('Claude'),
  fable: poolColor('Fable'),
  codex: poolColor('ChatGPT'),
};

interface ResetsPanelProps {
  entries: readonly QuotaFileEntry[];
  resolvedTheme: ResolvedTheme;
  displayName: (file: AuthFileItem) => string;
}

export function ResetsPanel({ entries, resolvedTheme, displayName }: ResetsPanelProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const cache = useAccountResetEntries();
  const targets = useMemo(() => entries.flatMap((entry) => resetTargetOf(entry) ?? []), [entries]);

  // Read when the page opens or the account list reloads, never on a timer; the cache
  // skips accounts read within RESET_MAX_AGE_MS.
  useEffect(() => {
    loadAccountResets(targets);
  }, [targets]);

  const rows = targets.map((target) => {
    const authIndex = normalizeAuthIndex(target.file.auth_index ?? target.file.authIndex) ?? '';
    const cached = cache[authIndex];
    return {
      target,
      cached,
      buckets: cached?.source ? resetBuckets(cached.source, now) : null,
    };
  });
  const totals = RESET_KINDS.flatMap((kind) => {
    const count = resetTotal(
      rows.flatMap((row) => row.buckets?.filter((b) => b.kind === kind) ?? [])
    );
    return count > 0 ? [{ kind, count }] : [];
  });
  // "None banked" only once every account has answered or failed.
  const settled = rows.every((row) => row.buckets !== null || row.cached?.error);

  const describe = (bucket: ResetBucket) =>
    [
      t(`quota_resets.hint_${bucket.kind}`),
      ...bucket.labels,
      bucket.expiresAt === null
        ? null
        : t('quota_resets.expires_at', {
            date: new Date(bucket.expiresAt).toLocaleString(i18n.resolvedLanguage, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          }),
    ]
      .filter(Boolean)
      .join('\n');

  if (rows.length === 0) return null;

  return (
    <section className={styles.panel} aria-labelledby="quota-resets-title">
      <header className={styles.header}>
        <h2 id="quota-resets-title" className={styles.title}>
          {t('quota_resets.title')}
        </h2>
        <span className={styles.totals}>
          {totals.length === 0
            ? settled && t('quota_resets.summary_none')
            : totals.map(({ kind, count }) => (
                <span key={kind} className={styles.total}>
                  <i style={dotStyle(kind)} aria-hidden="true" />
                  {count} {t(`quota_resets.short_${kind}`)}
                </span>
              ))}
        </span>
      </header>

      <ul className={styles.list}>
        {rows.map(({ target, cached, buckets }) => {
          const name = displayName(target.file);
          const icon = getAuthFileIcon(target.provider, resolvedTheme);
          return (
            <li key={target.file.name} className={styles.row}>
              <span className={styles.account}>
                {icon && <img className={styles.icon} src={icon} alt="" />}
                <strong title={name}>{name}</strong>
              </span>
              <span className={styles.resets} aria-busy={cached?.loading ?? true}>
                {buckets === null ? (
                  cached?.error ? (
                    <span className={styles.muted} role="status">
                      {t(`quota_resets.${cached.error}`)}
                    </span>
                  ) : (
                    <Skeleton width={132} height={28} rounded={999} />
                  )
                ) : buckets.length === 0 ? (
                  <span className={styles.muted}>{t('quota_resets.none')}</span>
                ) : (
                  buckets.map((bucket) => (
                    <span key={bucket.kind} className={styles.chip} title={describe(bucket)}>
                      <i style={dotStyle(bucket.kind)} aria-hidden="true" />
                      <strong>{bucket.count}×</strong>
                      {t(`quota_resets.kind_${bucket.kind}`)}
                      {bucket.expiresAt !== null && (
                        <span className={styles.expiry}>
                          {t('quota_resets.expires_in', {
                            duration: formatDuration(bucket.expiresAt - now),
                          })}
                        </span>
                      )}
                    </span>
                  ))
                )}
                {buckets !== null && cached?.error && (
                  <span
                    className={styles.stale}
                    role="img"
                    aria-label={t('quota_resets.stale')}
                    title={`${t(`quota_resets.${cached.error}`)}\n${t('quota_resets.stale')}`}
                  >
                    <IconAlertTriangle size={15} />
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const dotStyle = (kind: ResetKind) =>
  ({ '--dot-color': KIND_COLORS[kind] ?? 'var(--text-tertiary)' }) as CSSProperties;
