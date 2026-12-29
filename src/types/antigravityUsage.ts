import type { QuotaSample } from './lamplighter';

/** One quota window of a model group, such as the weekly limit of the Gemini models. */
export interface AntigravityUsageWindow {
  group: string;
  id: string;
  label: string;
  /** Window length as Antigravity names it, such as "5h" or "weekly". */
  length: string;
  resetAt: number | null;
  /** Observed amounts, oldest first; `remaining` is percent of the window, 0..100. */
  readings: QuotaSample[];
}

/** Quota left on one Antigravity account, recorded by the proxy. Instants are epoch ms. */
export interface AntigravityUsageAccount {
  authIndex: string;
  /** Subscription tier ID, such as "g1-pro-tier"; empty when unknown. */
  plan: string;
  /** Why the latest read failed; earlier readings stay valid. */
  error: string;
  observedAt: number | null;
  windows: AntigravityUsageWindow[];
}
