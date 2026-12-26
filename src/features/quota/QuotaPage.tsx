/**
 * Quota page: one chart per quota pool, built from the Lamplighter plugin's readings, and
 * one for the Higgsfield balance the proxy records.
 *
 * The page polls stored readings. Credentials Lamplighter does not record keep a manual quota
 * row; what the user reads there for Antigravity is charted too. Banked resets are read
 * separately for Claude and Codex.
 *
 * Kept from the previous page: the cacheGeneration session guard with request-id dedupe,
 * pruning quota caches when credentials disappear, and the single header-refresh slot.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { authFilesApi, lamplighterReadiness } from '@/services/api';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { IconChevronLeft, IconChevronRight } from '@/components/ui/icons';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useRevealGroup } from '@/hooks/motion';
import { useAuthStore, useNotificationStore, useQuotaStore, useThemeStore } from '@/stores';
import type {
  AntigravityQuotaState,
  ApiError,
  AuthFileItem,
  LamplighterAccount,
  LamplighterRange,
  ResolvedTheme,
} from '@/types';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { getQuotaCacheKey, getQuotaDisplayName } from '@/utils/quota/identity';
import { normalizeProviderId } from '@/utils/quota/validators';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';
import { ProviderTabs } from '@/features/authFiles/components/ProviderTabs';
import { getTypeLabel } from '@/features/authFiles/constants';
import { QuotaHeader } from './components/QuotaHeader';
import { QuotaLedgerGroupHeading, QuotaLedgerRow } from './components/QuotaLedger';
import { maskQuotaEmail, type LedgerWindow } from './quotaLedgerModel';
import {
  BURN_SPANS,
  FUTURE_USAGE,
  QUOTA_TAB_ORDER,
  type BurnSpanId,
  TYPICAL_RATE_SPAN_MS,
  type FutureUsageId,
  type PoolMetricId,
  type QuotaTabId,
} from './constants';
import {
  buildTabCounts,
  classifyQuotaFiles,
  filterEntriesByTab,
  type QuotaFileEntry,
} from './logic';
import { QUOTA_ADAPTERS, getQuotaSetter, type QuotaCardState } from './providers';
import type { QuotaProviderType } from './providers/types';
import { useQuotaActions } from './hooks/useQuotaActions';
import { useQuotaBatchLoader } from './hooks/useQuotaBatchLoader';
import { readQuotaUiState, writeQuotaUiState } from './uiState';
import { buildPools, type Pool } from './pool/poolModel';
import { PoolCard } from './pool/PoolCard';
import { formatDate, formatDuration, shiftDays, startOfLocalDay } from './pool/poolFormat';
import { useLamplighter } from './pool/useLamplighter';
import { higgsfieldPool } from './higgsfield/creditPool';
import { useHiggsfield } from './higgsfield/useHiggsfield';
import { accountPlanBadge, uniquePlanBadges } from './plans/accountPlan';
import { antigravityReadings } from './providers/antigravity/readings';
import { ResetsPanel } from './resets/ResetsPanel';
import {
  loadAccountResets,
  RESET_REFRESH_MIN_AGE_MS,
  resetTargetOf,
} from './resets/useAccountResets';
import styles from './QuotaPage.module.scss';

const BURN_SPAN_IDS = Object.keys(BURN_SPANS) as BurnSpanId[];
/** The chart shows two weeks: three days back and the rest ahead. */
const VIEW_DAYS = 14;
const VIEW_LEAD_DAYS = 3;
/** Lamplighter keeps about five weeks of history, so the view pages back four weeks. */
const MIN_WEEK_OFFSET = -4;
const MAX_WEEK_OFFSET = 1;

/** Smallest stored range that reaches back to `start`. */
function historyRangeFor(lookbackMs: number): LamplighterRange {
  if (lookbackMs <= 4 * DAY_MS) return '4d';
  if (lookbackMs <= 8 * DAY_MS) return '8d';
  if (lookbackMs <= 15 * DAY_MS) return '15d';
  return '36d';
}

const authIndexOf = (file: AuthFileItem) =>
  normalizeAuthIndex(file['auth_index'] ?? file.authIndex);

export function QuotaPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const navigate = useNavigate();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const resolvedTheme: ResolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const showNotification = useNotificationStore((state) => state.showNotification);
  const disableControls = connectionStatus !== 'connected';
  const revealRef = useRevealGroup<HTMLDivElement>();

  const [saved] = useState(() => readQuotaUiState() ?? {});
  const [chosenTab, setTab] = useState<QuotaTabId>(saved.tab ?? 'all');
  const [metric, setMetric] = useState<PoolMetricId>(saved.metric ?? 'remaining');
  const [burnSpan, setBurnSpan] = useState<BurnSpanId>(saved.burnSpan ?? '3h');
  const [future, setFuture] = useState<FutureUsageId>(saved.future ?? 'typical');
  const [showAccounts, setShowAccounts] = useState(saved.showAccounts ?? false);
  const [showEmails, setShowEmails] = useState(false);
  const [weekOffset, setWeekOffset] = useState(0);

  /* ---------- Credential list ---------- */

  const [files, setFiles] = useState<AuthFileItem[]>([]);
  const [filesLoading, setFilesLoading] = useState(true);
  const [filesError, setFilesError] = useState('');
  const sessionGeneration = useQuotaStore((state) => state.cacheGeneration);
  const [filesGeneration, setFilesGeneration] = useState<number | null>(null);
  const listRequestRef = useRef(0);

  const loadFiles = useCallback(async () => {
    const requestId = ++listRequestRef.current;
    if (connectionStatus !== 'connected') {
      setFiles([]);
      setFilesGeneration(null);
      setFilesLoading(false);
      return;
    }
    const isCurrent = () =>
      requestId === listRequestRef.current &&
      sessionGeneration === useQuotaStore.getState().cacheGeneration;
    setFilesLoading(true);
    setFilesError('');
    try {
      const data = await authFilesApi.list();
      if (!isCurrent()) return;
      setFiles(data?.files || []);
      setFilesGeneration(sessionGeneration);
    } catch (err: unknown) {
      if (!isCurrent()) return;
      setFilesError(err instanceof Error ? err.message : t('notification.refresh_failed'));
    } finally {
      if (isCurrent()) setFilesLoading(false);
    }
  }, [connectionStatus, sessionGeneration, t]);

  useEffect(() => {
    void loadFiles();
    return () => {
      listRequestRef.current += 1;
    };
  }, [loadFiles]);

  /* ---------- Lamplighter readings ---------- */

  const now = useNow();
  const viewStart = shiftDays(startOfLocalDay(shiftDays(now, -VIEW_LEAD_DAYS)), weekOffset * 7);
  const viewEnd = shiftDays(viewStart, VIEW_DAYS);
  const { feed, syncing, syncNow, reload } = useLamplighter(
    // The typical rate needs a full week of readings, even when the view starts later.
    historyRangeFor(Math.max(now - viewStart, TYPICAL_RATE_SPAN_MS)),
    !disableControls
  );
  const higgsfield = useHiggsfield(!disableControls);
  // An older proxy does not record credits, so a remembered tab may have nothing to show.
  const hasHiggsfield = higgsfield.credits !== null;
  const tab =
    chosenTab === 'higgsfield' && !hasHiggsfield && !higgsfield.loading ? 'all' : chosenTab;

  /* ---------- Per-account quota cache (rows the user expands or refreshes) ---------- */

  const antigravityQuota = useQuotaStore((state) => state.antigravityQuota);
  const claudeQuota = useQuotaStore((state) => state.claudeQuota);
  const codexQuota = useQuotaStore((state) => state.codexQuota);
  const devinQuota = useQuotaStore((state) => state.devinQuota);
  const kimiQuota = useQuotaStore((state) => state.kimiQuota);
  const metaQuota = useQuotaStore((state) => state.metaQuota);
  const pluginQuota = useQuotaStore((state) => state.pluginQuota);
  const xaiQuota = useQuotaStore((state) => state.xaiQuota);
  const quotaByType = useMemo(
    () =>
      ({
        antigravity: antigravityQuota,
        claude: claudeQuota,
        codex: codexQuota,
        devin: devinQuota,
        kimi: kimiQuota,
        meta: metaQuota,
        plugin: pluginQuota,
        xai: xaiQuota,
      }) as unknown as Record<QuotaProviderType, Record<string, QuotaCardState>>,
    [
      antigravityQuota,
      claudeQuota,
      codexQuota,
      devinQuota,
      kimiQuota,
      metaQuota,
      pluginQuota,
      xaiQuota,
    ]
  );
  const getQuota = useCallback(
    (entry: QuotaFileEntry): QuotaCardState | undefined =>
      quotaByType[entry.type][getQuotaCacheKey(entry.file)],
    [quotaByType]
  );

  const entries = useMemo(() => classifyQuotaFiles(files), [files]);

  const refreshEverything = useCallback(() => {
    void loadFiles();
    void reload();
    loadAccountResets(
      entries.flatMap((entry) => resetTargetOf(entry) ?? []),
      RESET_REFRESH_MIN_AGE_MS
    );
  }, [entries, loadFiles, reload]);
  useHeaderRefresh(refreshEverything);

  const tabCounts = useMemo(() => {
    const counts = buildTabCounts(entries);
    if (hasHiggsfield) {
      counts.higgsfield = 1;
      counts.all += 1;
    }
    return counts;
  }, [entries, hasHiggsfield]);
  const tabEntries = useMemo(() => filterEntriesByTab(entries, tab), [entries, tab]);
  // Plugin quotas are not a provider of their own; their tab appears only when one exists.
  const tabIds = [
    'all',
    ...QUOTA_TAB_ORDER.filter((type) => type !== 'plugin' || tabCounts.plugin > 0),
    ...(hasHiggsfield ? ['higgsfield'] : []),
  ];
  const entryByIndex = useMemo(
    () =>
      new Map(
        entries.flatMap((entry) => {
          const index = authIndexOf(entry.file);
          return index ? [[index, entry] as const] : [];
        })
      ),
    [entries]
  );

  // Drop cached quota of credentials that no longer exist once the list has settled.
  useEffect(() => {
    if (filesLoading || filesError || filesGeneration !== sessionGeneration) return;
    const survivorsByType = new Map<QuotaProviderType, Set<string>>(
      QUOTA_TAB_ORDER.map((type) => [type, new Set<string>()])
    );
    entries.forEach((entry) => survivorsByType.get(entry.type)?.add(getQuotaCacheKey(entry.file)));
    QUOTA_TAB_ORDER.forEach((type) => {
      const survivors = survivorsByType.get(type) ?? new Set<string>();
      getQuotaSetter(QUOTA_ADAPTERS[type])((prev) => {
        const staleKeys = Object.keys(prev).filter((name) => !survivors.has(name));
        if (staleKeys.length === 0) return prev;
        const next = { ...prev };
        staleKeys.forEach((name) => delete next[name]);
        return next;
      });
    });
  }, [entries, filesError, filesGeneration, filesLoading, sessionGeneration]);

  const displayNameFor = useCallback(
    (name: string) => (showEmails ? name : maskQuotaEmail(name)),
    [showEmails]
  );
  const { batchLoading, loadQuota } = useQuotaBatchLoader();
  const { resettingQuotaName, refreshQuota, resetQuota } = useQuotaActions(
    disableControls,
    displayNameFor
  );
  const canUseActions = !disableControls && !filesLoading && filesGeneration === sessionGeneration;

  /* ---------- Pools ---------- */

  const ready = feed.phase === 'ready' ? feed : null;
  const trackedAccounts = useMemo(
    () => new Map((ready?.status.accounts ?? []).map((account) => [account.authIndex, account])),
    [ready]
  );
  const recordedAccounts = useMemo(
    () =>
      (ready?.status.accounts ?? []).filter(
        (account) =>
          // Lamplighter can list a credential before it has recorded any windows, and a
          // recording may outlive a credential that was disabled or removed.
          account.groups.some((group) => group.windows.length > 0) &&
          entryByIndex.get(account.authIndex)?.type === normalizeProviderId(account.provider)
      ),
    [ready, entryByIndex]
  );
  const recordedIndexes = useMemo(
    () => new Set(recordedAccounts.map((account) => account.authIndex)),
    [recordedAccounts]
  );
  const pools = useMemo(() => {
    const manual = [...entryByIndex].flatMap(([authIndex, { file, type }]) => {
      if (type !== 'antigravity' || recordedIndexes.has(authIndex)) return [];
      const quota: AntigravityQuotaState | undefined = antigravityQuota[getQuotaCacheKey(file)];
      return antigravityReadings(authIndex, getQuotaDisplayName(file), quota, t) ?? [];
    });
    const manualSeries = manual.flatMap(({ series }) => series);
    const credits = higgsfieldPool(higgsfield.credits);
    return [
      ...buildPools({
        status: {
          accounts: [...recordedAccounts, ...manual.map(({ account }) => account)],
          groupOrder: ready?.status.groupOrder ?? [],
        },
        history: { series: [...(ready?.history?.series ?? []), ...manualSeries] },
        recent: { series: [...(ready?.recent?.series ?? []), ...manualSeries] },
        weightOf: (account) =>
          ready?.status.accountWeights[entryByIndex.get(account.authIndex)?.file.name ?? ''] ??
          account.defaultWeight,
      }),
      ...(credits ? [credits] : []),
    ];
  }, [
    ready,
    recordedAccounts,
    recordedIndexes,
    entryByIndex,
    antigravityQuota,
    higgsfield.credits,
    t,
  ]);
  const visiblePools = pools.filter(
    (pool) => tab === 'all' || normalizeProviderId(pool.provider) === tab
  );

  const untrackedEntries = useMemo(
    () =>
      feed.phase === 'loading'
        ? []
        : tabEntries.filter((entry) => !recordedIndexes.has(authIndexOf(entry.file) ?? '')),
    [feed.phase, tabEntries, recordedIndexes]
  );

  /* ---------- Rows ---------- */

  const readNote = (
    account: { error: string; observedAt: number | null } | undefined
  ): ReactNode => {
    if (!account) return undefined;
    const { observedAt } = account;
    if (account.error) {
      return (
        <span className={styles.readFailed} title={account.error}>
          {t('quota_management.account_read_failed', { error: account.error })}
        </span>
      );
    }
    if (!observedAt) return undefined;
    return now - observedAt < 60_000
      ? t('quota_management.account_read_now')
      : t('quota_management.account_read_ago', { time: formatDuration(now - observedAt) });
  };

  const recordedWindows = (account: LamplighterAccount | undefined, sourceLabel: string) =>
    account?.groups
      .find((group) => group.sourceLabel === sourceLabel)
      ?.windows.map((window): LedgerWindow => ({
        id: window.id,
        label:
          window.kind === 'other'
            ? window.label
            : t(window.kind === '5h' ? 'quota_management.window_5h' : 'quota_management.window_7d'),
        remaining: window.remaining,
        resetAtMs: window.resetAt,
        periodHours: window.kind === '5h' ? 5 : window.kind === '7d' ? 168 : null,
      })) ?? [];

  const renderRow = (
    entry: QuotaFileEntry,
    extra?: {
      poolLabel?: string;
      windows?: LedgerWindow[];
      note: ReactNode;
      charted?: boolean;
    }
  ) => (
    <QuotaLedgerRow
      key={`${entry.type}:${getQuotaCacheKey(entry.file)}`}
      entry={entry}
      quota={getQuota(entry)}
      resolvedTheme={resolvedTheme}
      canRefresh={canUseActions && !entry.file.disabled}
      resetting={resettingQuotaName === getQuotaCacheKey(entry.file)}
      entranceDelayMs={null}
      displayName={displayNameFor(getQuotaDisplayName(entry.file))}
      showEmails={showEmails}
      poolLabel={extra?.poolLabel}
      recordedWindows={extra?.windows}
      recordedNote={extra?.note}
      charted={extra?.charted}
      onRefresh={() => {
        void refreshQuota(entry.file, QUOTA_ADAPTERS[entry.type]);
        const target = resetTargetOf(entry);
        if (target) loadAccountResets([target], RESET_REFRESH_MIN_AGE_MS);
      }}
      onReset={() => resetQuota(entry.file, QUOTA_ADAPTERS[entry.type])}
    />
  );

  /** An account read by hand: once charted, its row keeps the actions and says how fresh it is. */
  const manualRow = (entry: QuotaFileEntry) => {
    const authIndex = authIndexOf(entry.file);
    const charted = pools
      .flatMap((pool) => pool.accounts)
      .find((account) => account.authIndex === authIndex);
    return charted && { note: readNote(charted), charted: true };
  };

  /* ---------- Header action ---------- */

  const loadedCount = entries.filter((entry) => getQuota(entry)?.status === 'success').length;

  const readiness = ready ? lamplighterReadiness(ready.status) : null;

  const handleSync = () => {
    if (hasHiggsfield) void higgsfield.readNow();
    syncNow().catch((err: unknown) =>
      showNotification(
        t('quota_management.sync_failed', {
          // A 503 means the plugin is not running yet; its own text is not localized.
          message:
            (err as ApiError)?.status === 503
              ? t('quota_management.lamplighter_starting')
              : err instanceof Error
                ? err.message
                : String(err),
        }),
        'error'
      )
    );
  };

  const settings = {
    metric,
    burnSpanMs: BURN_SPANS[burnSpan] * HOUR_MS,
    future,
    viewStart,
    viewEnd,
    now,
    atToday: weekOffset === 0,
  };

  const accountName = (authIndex: string) => {
    const account = trackedAccounts.get(authIndex);
    if (!account) return authIndex;
    return showEmails && account.email ? account.email : account.title;
  };

  const accountRows = (pool: Pool) => {
    // A row covers every window of its group, so it goes under the group's first chart only.
    const isFirstOfGroup =
      visiblePools.find(
        (other) => other.provider === pool.provider && other.sourceLabel === pool.sourceLabel
      ) === pool;
    if (!isFirstOfGroup) return null;
    const rows = pool.accounts.flatMap((account) => {
      const entry = entryByIndex.get(account.authIndex);
      // Accounts Lamplighter does not record have their row below the charts.
      if (!entry || !recordedIndexes.has(account.authIndex)) return [];
      return renderRow(entry, {
        poolLabel: pool.sourceLabel,
        windows: recordedWindows(trackedAccounts.get(account.authIndex), pool.sourceLabel),
        note: readNote(account),
      });
    });
    return rows.length > 0 ? rows : null;
  };

  const loading = filesLoading || feed.phase === 'loading';
  const showsHiggsfield = hasHiggsfield && (tab === 'all' || tab === 'higgsfield');
  const isEmpty = !loading && tabEntries.length === 0 && !showsHiggsfield;
  const emptyPrefix =
    tab === 'all' || tab === 'higgsfield' ? 'quota_management' : QUOTA_ADAPTERS[tab].i18nPrefix;

  return (
    <div className={styles.page} ref={revealRef}>
      <QuotaHeader
        totalCount={entries.length}
        detail={
          ready
            ? t('quota_management.meta_tracked', { count: recordedIndexes.size })
            : loadedCount > 0
              ? t('quota_management.meta_loaded', { count: loadedCount })
              : undefined
        }
        showEmails={showEmails}
        onToggleEmails={() => setShowEmails((shown) => !shown)}
        {...(ready
          ? {
              actionLabel: t('quota_management.sync_now'),
              actionTitle: t(
                readiness === 'ready'
                  ? 'quota_management.sync_now_hint'
                  : 'quota_management.sync_unavailable'
              ),
              busy: syncing,
              disabled: disableControls || readiness !== 'ready',
              onAction: handleSync,
            }
          : {
              actionLabel: t('quota_management.refresh_all_credentials'),
              busy: batchLoading,
              disabled:
                disableControls || loading || (untrackedEntries.length === 0 && !showsHiggsfield),
              onAction: () => {
                void loadQuota(untrackedEntries);
                if (showsHiggsfield) void higgsfield.readNow();
              },
            })}
      />

      <section className={styles.workbench}>
        <div className={styles.tabsRow} data-reveal>
          <ProviderTabs
            types={tabIds}
            counts={tabCounts}
            active={tab}
            resolvedTheme={resolvedTheme}
            onChange={(next) => {
              setTab(next as QuotaTabId);
              writeQuotaUiState({ tab: next as QuotaTabId });
            }}
          />
        </div>

        {visiblePools.length > 0 && (
          <div className={styles.controls}>
            <SegmentedControl
              value={metric}
              ariaLabel={t('quota_management.metric_label')}
              options={[
                { value: 'remaining', label: t('quota_management.metric_remaining') },
                { value: 'drain', label: t('quota_management.metric_drain') },
              ]}
              onChange={(value) => {
                setMetric(value);
                writeQuotaUiState({ metric: value });
              }}
            />
            <div className={styles.controlGroup}>
              <span className={styles.controlLabel}>{t('quota_management.burn_label')}</span>
              <SegmentedControl
                value={burnSpan}
                ariaLabel={t('quota_management.burn_label')}
                options={BURN_SPAN_IDS.map((value) => ({ value, label: value }))}
                onChange={(value) => {
                  setBurnSpan(value);
                  writeQuotaUiState({ burnSpan: value });
                }}
              />
            </div>
            <div className={styles.controlGroup}>
              <span className={styles.controlLabel}>{t('quota_management.future_label')}</span>
              <Select
                className={styles.futureSelect}
                value={future}
                size="sm"
                fullWidth={false}
                ariaLabel={t('quota_management.future_label')}
                options={FUTURE_USAGE.map((value) => ({
                  value,
                  label: t(`quota_management.future_${value}`, { span: burnSpan }),
                }))}
                onChange={(value) => {
                  const next = FUTURE_USAGE.find((id) => id === value) ?? 'typical';
                  setFuture(next);
                  writeQuotaUiState({ future: next });
                }}
              />
            </div>
            <button
              type="button"
              className={showAccounts ? `${styles.toggle} ${styles.toggleOn}` : styles.toggle}
              aria-pressed={showAccounts}
              onClick={() => {
                setShowAccounts(!showAccounts);
                writeQuotaUiState({ showAccounts: !showAccounts });
              }}
            >
              {t('quota_management.accounts_toggle')}
            </button>

            <div className={styles.rangeNav}>
              <span className={styles.rangeLabel}>
                {t('quota_management.range_label', {
                  from: formatDate(viewStart, locale),
                  to: formatDate(viewEnd - 1, locale),
                })}
              </span>
              <button
                type="button"
                className={styles.navButton}
                aria-label={t('quota_management.range_earlier')}
                disabled={weekOffset <= MIN_WEEK_OFFSET}
                onClick={() => setWeekOffset(weekOffset - 1)}
              >
                <IconChevronLeft size={16} />
              </button>
              <button
                type="button"
                className={weekOffset === 0 ? `${styles.toggle} ${styles.toggleOn}` : styles.toggle}
                aria-pressed={weekOffset === 0}
                onClick={() => setWeekOffset(0)}
              >
                {t('quota_management.range_today')}
              </button>
              <button
                type="button"
                className={styles.navButton}
                aria-label={t('quota_management.range_later')}
                disabled={weekOffset >= MAX_WEEK_OFFSET}
                onClick={() => setWeekOffset(weekOffset + 1)}
              >
                <IconChevronRight size={16} />
              </button>
            </div>
          </div>
        )}

        {filesError && (
          <div className={styles.errorBanner} role="alert">
            {filesError}
          </div>
        )}
        {feed.phase === 'error' && (
          <div className={styles.errorBanner} role="alert">
            {t('quota_management.lamplighter_error', { message: feed.message })}
          </div>
        )}
        {ready && readiness !== 'ready' && (
          <div
            className={styles.staleBanner}
            role="status"
            title={ready.status.lockError || ready.status.configError || undefined}
          >
            {t(`quota_management.lamplighter_${readiness}`, { error: ready.status.configError })}
          </div>
        )}
        {ready?.pollError && (
          <div className={styles.staleBanner} role="status">
            {t('quota_management.lamplighter_stale', { message: ready.pollError })}
          </div>
        )}
        {feed.phase === 'missing' && !isEmpty && (
          <div className={styles.notice}>
            <div>
              <h2>{t('quota_management.lamplighter_missing_title')}</h2>
              <p>{t('quota_management.lamplighter_missing_desc')}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => navigate('/plugin-store')}>
              {t('quota_management.lamplighter_install')}
            </Button>
          </div>
        )}

        {loading ? (
          <div className={styles.pools} aria-hidden="true">
            <Skeleton height={470} rounded={16} />
            <Skeleton height={470} rounded={16} />
          </div>
        ) : isEmpty ? (
          <EmptyState
            title={t(`${emptyPrefix}.empty_title`)}
            description={t(`${emptyPrefix}.empty_desc`)}
            action={
              tab === 'all' ? undefined : (
                <Button variant="secondary" size="sm" onClick={() => setTab('all')}>
                  {t('auth_files.filter_all')}
                </Button>
              )
            }
          />
        ) : (
          <>
            <ResetsPanel
              entries={tabEntries}
              resolvedTheme={resolvedTheme}
              displayName={(file) => displayNameFor(getQuotaDisplayName(file))}
            />

            {visiblePools.length > 0 && (
              <div className={styles.pools}>
                {visiblePools.map((pool) => (
                  <PoolCard
                    key={pool.id}
                    pool={pool}
                    providerType={normalizeProviderId(pool.provider)}
                    settings={settings}
                    resolvedTheme={resolvedTheme}
                    planBadges={uniquePlanBadges(
                      pool.accounts.map(({ authIndex, plan }) => {
                        const entry = entryByIndex.get(authIndex);
                        if (entry) return accountPlanBadge(entry, plan, getQuota(entry), t);
                        return plan
                          ? { label: plan.charAt(0).toUpperCase() + plan.slice(1), tier: 'plain' }
                          : null;
                      })
                    )}
                    note={pool.unit === 'credits' ? readNote(pool.accounts[0]) : undefined}
                    accountName={accountName}
                  >
                    {showAccounts ? accountRows(pool) : null}
                  </PoolCard>
                ))}
              </div>
            )}

            {showsHiggsfield && higgsfield.credits?.readings.length === 0 && (
              <div className={styles.notice}>
                <div>
                  <h2>{getTypeLabel(t, 'higgsfield')}</h2>
                  <p>
                    {higgsfield.credits.installed
                      ? higgsfield.credits.error
                        ? t('quota_management.higgsfield_failed', {
                            error: higgsfield.credits.error,
                          })
                        : t('quota_management.higgsfield_waiting')
                      : t('quota_management.higgsfield_missing')}
                  </p>
                </div>
              </div>
            )}

            {untrackedEntries.length > 0 && (
              <div className={styles.ledger}>
                {untrackedEntries.map((entry, index) => (
                  <div key={`${entry.type}:${getQuotaCacheKey(entry.file)}`}>
                    {untrackedEntries[index - 1]?.type !== entry.type && (
                      <QuotaLedgerGroupHeading
                        type={entry.type}
                        count={untrackedEntries.filter((item) => item.type === entry.type).length}
                      />
                    )}
                    {renderRow(entry, manualRow(entry))}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
