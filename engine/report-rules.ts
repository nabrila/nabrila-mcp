/** Rules shared by the report API and the viewer (architecture.md, sections 3.3 and 3.5). */

/** `nbr_` + 32 random bytes in base64url, as `private.generate_app_key()` makes it. */
const APP_KEY = /^nbr_[A-Za-z0-9_-]{43}$/;
/** At least 128 random bits in base64url, so ids cannot be enumerated. */
const REPORT_ID = /^[A-Za-z0-9_-]{22,64}$/;

export const REPORT_ID_BYTES = 16;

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
