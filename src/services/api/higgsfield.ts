/**
 * Higgsfield credit balance, recorded by the proxy from the Higgsfield CLI signed in on its
 * machine. Higgsfield reports only the current balance; the history is what was observed.
 */

import { isRecord } from '@/utils/helpers';
import type { HiggsfieldCredits } from '@/types';
import { recordedUsageApi } from './recordedUsage';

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

export const higgsfieldApi = recordedUsageApi(
  '/observability/usage/higgsfield',
  normalizeHiggsfieldCredits
);
