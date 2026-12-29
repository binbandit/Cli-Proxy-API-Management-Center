/** Usage recorded by the proxy. Polling reads only the proxy's record, never the provider. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, type RecordedUsageApi } from '@/services/api';
import { useNow } from '@/hooks/useNow';

export function useRecordedUsage<T>(api: RecordedUsageApi<T>, enabled: boolean) {
  const now = useNow();
  const [usage, setUsage] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async (request: () => Promise<T | null>) => {
    const requestId = ++requestRef.current;
    const revision = apiClient.getConnectionRevision();
    const isCurrent = () =>
      requestId === requestRef.current && revision === apiClient.getConnectionRevision();
    try {
      const next = await request();
      if (isCurrent()) setUsage(next);
    } catch {
      // The page already reports a lost connection; keep the last readings on screen.
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  // `now` ticks once a minute, which is often enough for usage recorded every 15 minutes. A
  // poll waits for a read in progress, whose newer answer it would otherwise replace.
  useEffect(() => {
    if (!enabled || reading) return;
    const poll = () => {
      if (document.visibilityState === 'visible') void load(api.recorded);
    };
    poll();
    document.addEventListener('visibilitychange', poll);
    return () => document.removeEventListener('visibilitychange', poll);
  }, [api, enabled, load, now, reading]);

  /** Ask the proxy to read the provider now, then show the new readings. */
  const readNow = useCallback(async () => {
    setReading(true);
    await load(api.readNow);
    setReading(false);
  }, [api, load]);

  return { usage, loading: enabled && loading, reading, readNow };
}
