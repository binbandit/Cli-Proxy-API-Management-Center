import type { QuotaSample } from './lamplighter';

export interface HiggsfieldCredits {
  /** Whether the Higgsfield CLI is installed on the proxy's machine. */
  installed: boolean;
  plan: string;
  /** Why the latest read failed; earlier readings stay valid. */
  error: string;
  /** Observed balances, oldest first; `remaining` counts credits. */
  readings: QuotaSample[];
}
