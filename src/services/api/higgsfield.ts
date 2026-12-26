/**
 * Higgsfield credit balance, recorded by the proxy from the Higgsfield CLI signed in on its
 * machine. Higgsfield reports only the current balance; the history is what was observed.
 */

import { isRecord } from '@/utils/helpers';
import type { ApiError, HiggsfieldCredits } from '@/types';
import { apiClient } from './client';

const PATH = '/observability/usage/higgsfield';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function normalizeHiggsfieldCredits(raw: unknown): HiggsfieldCredits {
  const data = isRecord(raw) ? raw : {};
  const readings = Array.isArray(data.readings) ? data.readings : [];
  return {
    installed: data.installed === true,
    plan: text(data.plan),
    error: text(data.error),
    readings: readings
      .flatMap((item: unknown) =>
        isRecord(item) && Number.isFinite(item.at) && Number.isFinite(item.credits)
          ? [{ at: Number(item.at) * 1000, remaining: Number(item.credits) }]
          : []
      )
      .sort((a, b) => a.at - b.at),
  };
}

export const higgsfieldApi = {
  /** Null when this proxy does not record Higgsfield credits. */
  async credits(): Promise<HiggsfieldCredits | null> {
    try {
      return normalizeHiggsfieldCredits(await apiClient.get(PATH));
    } catch (error) {
      if ((error as ApiError)?.status === 404) return null;
      throw error;
    }
  },

  /** Ask the proxy to read the balance now. */
  async read(): Promise<HiggsfieldCredits> {
    return normalizeHiggsfieldCredits(await apiClient.post(PATH));
  },
};
