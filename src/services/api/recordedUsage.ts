import type { ApiError } from '@/types';
import { apiClient } from './client';

/** Usage the proxy reads on its own every 15 minutes and keeps the history of. */
export interface RecordedUsageApi<T> {
  /** What the proxy has recorded; null when this proxy version does not record it. */
  recorded: () => Promise<T | null>;
  /** Ask the proxy to read the current usage now. */
  readNow: () => Promise<T>;
}

export const recordedUsageApi = <T>(
  path: string,
  normalize: (raw: unknown) => T
): RecordedUsageApi<T> => ({
  async recorded() {
    try {
      return normalize(await apiClient.get(path));
    } catch (error) {
      if ((error as ApiError)?.status === 404) return null;
      throw error;
    }
  },
  readNow: async () => normalize(await apiClient.post(path)),
});
