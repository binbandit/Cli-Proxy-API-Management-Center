/** Recorded Higgsfield credits. Polling reads only the proxy's record, never Higgsfield. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, higgsfieldApi } from '@/services/api';
import { useNow } from '@/hooks/useNow';
import type { HiggsfieldCredits } from '@/types';

export function useHiggsfield(enabled: boolean) {
  const now = useNow();
  const [credits, setCredits] = useState<HiggsfieldCredits | null>(null);
  const [loading, setLoading] = useState(true);
  const requestRef = useRef(0);

  const load = useCallback(async (request: () => Promise<HiggsfieldCredits | null>) => {
    const requestId = ++requestRef.current;
    const revision = apiClient.getConnectionRevision();
    const isCurrent = () =>
      requestId === requestRef.current && revision === apiClient.getConnectionRevision();
    try {
      const next = await request();
      if (isCurrent()) setCredits(next);
    } catch {
      // The page already reports a lost connection; keep the last readings on screen.
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  // `now` ticks once a minute, which is often enough for a balance read every 15 minutes.
  useEffect(() => {
    if (!enabled) return;
    if (document.visibilityState === 'visible') void load(higgsfieldApi.credits);
  }, [enabled, load, now]);

  const readNow = useCallback(() => load(higgsfieldApi.read), [load]);
  return { credits, loading: enabled && loading, readNow };
}
