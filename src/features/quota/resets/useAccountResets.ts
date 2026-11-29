/**
 * Session cache of every Claude and Codex account's banked resets.
 *
 * Lamplighter does not record resets, so they are read from the provider: once per account
 * when the quota page opens, and again only after RESET_MAX_AGE_MS or when the user refreshes.
 * Reads never retry on their own, and a failed read keeps the last answer on screen. The cache
 * belongs to one connection; a new connection starts empty.
 */

import { create } from 'zustand';
import { apiClient } from '@/services/api/client';
import { AnthropicResetGrantError, readClaudeResetGrants } from '@/services/api/claudeResetGrants';
import type { AuthFileItem } from '@/types';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { getStatusFromError } from '@/utils/quota';
import { MINUTE_MS } from '@/utils/time/durations';
import type { QuotaFileEntry } from '../logic';
import { readCodexResetCredits } from '../providers/codex/data';
import type { AccountResetSource } from './accountResets';

export const RESET_MAX_AGE_MS = 10 * MINUTE_MS;
/** An explicit refresh re-reads only accounts read longer ago than this. */
export const RESET_REFRESH_MIN_AGE_MS = MINUTE_MS;

export interface ResetTarget {
  provider: AccountResetSource['provider'];
  file: AuthFileItem;
}

/** The account behind a quota row, when its provider banks resets. */
export const resetTargetOf = (entry: QuotaFileEntry): ResetTarget | null =>
  (entry.type === 'claude' || entry.type === 'codex') && !entry.file.disabled
    ? { provider: entry.type, file: entry.file }
    : null;

export interface AccountResetsEntry {
  /** Last answer the provider gave; kept while a newer read is pending or after it failed. */
  source: AccountResetSource | null;
  loading: boolean;
  error: 'rate_limited' | 'failed' | null;
  attemptedAt: number;
}

interface AccountResetsState {
  revision: number;
  entries: Record<string, AccountResetsEntry>;
}

export const useAccountResetsStore = create<AccountResetsState>(() => ({
  revision: apiClient.getConnectionRevision(),
  entries: {},
}));

/** Latest read per account; an older read that settles later is ignored. */
const latestRead = new Map<string, number>();
let readCount = 0;

const authIndexOf = (file: AuthFileItem) => normalizeAuthIndex(file.auth_index ?? file.authIndex);

/** Entries of the current connection, dropping those of an earlier one. */
function currentEntries() {
  const revision = apiClient.getConnectionRevision();
  if (useAccountResetsStore.getState().revision !== revision) {
    useAccountResetsStore.setState({ revision, entries: {} });
  }
  return useAccountResetsStore.getState().entries;
}

function setEntry(authIndex: string, entry: AccountResetsEntry) {
  useAccountResetsStore.setState((state) => ({
    entries: { ...state.entries, [authIndex]: entry },
  }));
}

const readSource = async (target: ResetTarget, authIndex: string): Promise<AccountResetSource> =>
  target.provider === 'claude'
    ? { provider: 'claude', status: await readClaudeResetGrants(authIndex) }
    : { provider: 'codex', credits: await readCodexResetCredits(target.file) };

const isRateLimited = (error: unknown) =>
  error instanceof AnthropicResetGrantError
    ? error.code === 'rate_limited'
    : getStatusFromError(error) === 429;

/**
 * Reads the resets of every target last read more than `maxAgeMs` ago. A `maxAgeMs` of 0 also
 * replaces a pending read, so the answer reflects a reset that was just spent.
 */
export function loadAccountResets(targets: readonly ResetTarget[], maxAgeMs = RESET_MAX_AGE_MS) {
  const entries = currentEntries();
  const { revision } = useAccountResetsStore.getState();
  const now = Date.now();
  for (const target of targets) {
    const authIndex = authIndexOf(target.file);
    if (!authIndex) continue;
    const previous = entries[authIndex];
    if (previous && maxAgeMs > 0 && (previous.loading || now - previous.attemptedAt < maxAgeMs)) {
      continue;
    }
    const read = ++readCount;
    latestRead.set(authIndex, read);
    setEntry(authIndex, {
      source: previous?.source ?? null,
      error: previous?.error ?? null,
      loading: true,
      attemptedAt: now,
    });
    const settle = (update: Pick<AccountResetsEntry, 'error'> & Partial<AccountResetsEntry>) => {
      const current = useAccountResetsStore.getState().entries[authIndex];
      if (!current || revision !== apiClient.getConnectionRevision()) return;
      if (latestRead.get(authIndex) !== read) return;
      setEntry(authIndex, { ...current, ...update, loading: false });
    };
    readSource(target, authIndex).then(
      (source) => settle({ source, error: null }),
      (error: unknown) => settle({ error: isRateLimited(error) ? 'rate_limited' : 'failed' })
    );
  }
}

/** Every account's entry for the current connection, keyed by auth index. */
export function useAccountResetEntries(): Record<string, AccountResetsEntry> {
  const state = useAccountResetsStore();
  return state.revision === apiClient.getConnectionRevision() ? state.entries : {};
}

export function useAccountResets(authIndex: string | null): AccountResetsEntry | undefined {
  return useAccountResetEntries()[authIndex ?? ''];
}
