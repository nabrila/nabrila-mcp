/** Rules shared by the report API and the viewer (architecture.md, sections 3.3 and 3.5). */

import { toBase64url } from './base64url';
import { quotaResetsOn } from './panel-summary';

/** `nbr_` + 32 random bytes in base64url, as `private.generate_app_key()` makes it. */
const APP_KEY = /^nbr_[A-Za-z0-9_-]{43}$/;
/** At least 128 bits nobody can guess, in base64url, so ids cannot be enumerated. */
const REPORT_ID = /^[A-Za-z0-9_-]{22,64}$/;

/**
 * An SDK marks with it a report that waited in its outbox (`1`). Those count apart from the new
 * ones in the burst limit of the key, so a team that comes back online together does not get in
 * the way of someone who is sending a report. SDKs up to 0.8.2 (Flutter) and 0.5.2 (React Native)
 * do not send it: all their uploads count together, as before.
 */
export const SAVED_HEADER = 'x-nabrila-saved';

export const REPORT_ID_BYTES = 16;

/**
 * The id of an uploaded report: the first 128 bits of the SHA-256 of its envelope, so the phone
 * that sealed it can know its link before the upload ends. The envelope is encrypted with a key
 * and an IV made for it alone, so its hash is as hard to guess as random bits.
 */
export const reportIdOf = (envelopeHash: Uint8Array): string =>
  toBase64url(envelopeHash.subarray(0, REPORT_ID_BYTES));

export const FLAG_REASONS = ['illegal', 'malware', 'personal_data', 'spam', 'other'] as const;
export type FlagReason = (typeof FLAG_REASONS)[number];

export const isReportId = (id: string): boolean => REPORT_ID.test(id);

/**
 * The public example report (T-18): a static file in the real format, not a row in
 * `reports_index`, so it never expires and the purge never sees it. Its key opens only it.
 * `scripts/example-report/make.mjs` builds the file with the same key.
 */
export const EXAMPLE_REPORT_ID = 'example';
export const EXAMPLE_REPORT_KEY = 'Ezxn0YsB2P47DAg8sC-bR1xBF0GW8tzc1K7KEuZQE6g';
export const EXAMPLE_REPORT_FILE = '/example-report.nbr';

export const isFlagReason = (value: unknown): value is FlagReason =>
  FLAG_REASONS.some((reason) => reason === value);

/** The appKey from `Authorization: Bearer nbr_…`, or null when it cannot be one. */
export function bearerAppKey(header: string | null): string | null {
  const match = /^Bearer (\S+)$/.exec(header ?? '');
  const key = match?.[1];
  return key && APP_KEY.test(key) ? key : null;
}

/**
 * The viewer's phases where the report exists and was downloaded, even if it does not open
 * here: the person can still flag it. Not the other states (nothing was downloaded, or the
 * report is gone) and never the public example.
 */
const REPORTABLE_PHASES = ['missing_key', 'wrong_key', 'invalid', 'too_large'];

export const canReport = (phase: string, isExample: boolean): boolean =>
  !isExample && REPORTABLE_PHASES.includes(phase);

/** One day: how long an app paused by the plan waits before its saved reports try again. */
export const PLAN_LIMIT_RETRY_SECONDS = 86_400;

/**
 * Seconds the SDK should wait before sending an upload the API refused with [code] again
 * (`Retry-After`, D28), or null when the refusal is final. `quota` waits for the month to reset
 * (the 1st, UTC); `plan_limit` (an app paused after a downgrade, or a frozen workspace) has no
 * known end, so it asks again in a day. The Flutter SDK up to 0.3.0 treats both as final and ignores
 * the header, as before.
 */
export function uploadRetryAfter(code: string, status: number, now: Date): number | null {
  switch (code) {
    case 'rate_limited':
      return 60;
    // The cap counts the last 24 hours: an hour later some room may be back.
    case 'app_cap':
      return 3600;
    case 'quota':
      return Math.max(1, Math.ceil((Date.parse(quotaResetsOn(now)) - now.getTime()) / 1000));
    case 'plan_limit':
      return PLAN_LIMIT_RETRY_SECONDS;
    default:
      return status === 503 ? 30 : null;
  }
}
