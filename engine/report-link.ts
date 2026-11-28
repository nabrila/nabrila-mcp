/** Pieces of a report link (`/r/<id>#k=<key>`) that need no browser to read. */

/** The key after `#k=`, or null when the fragment carries none. */
export function keyFromHash(hash: string): string | null {
  const key = new URLSearchParams(hash.replace(/^#/, '')).get('k');
  return key ? key : null;
}

/**
 * The link to a report, built from its parts and never copied from the address bar: whatever
 * someone appended after `#k=…` stays out of what is shared or sent to an agent (CL-16). Without
 * a key it is the internal link, which only opens for members of the team.
 */
export function reportLink(origin: string, id: string, key: string | null = null): string {
  const base = `${origin}/r/${encodeURIComponent(id)}`;
  return key ? `${base}#k=${encodeURIComponent(key)}` : base;
}

export type RelativeParts = {
  value: number;
  unit: 'second' | 'minute' | 'hour' | 'day' | 'month';
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago something happened, as a negative value and the unit for `Intl.RelativeTimeFormat`.
 * Under a minute (or a clock slightly ahead) it is zero seconds, which reads "now".
 */
export function relativeParts(iso: string, nowMs: number): RelativeParts {
  const ago = Math.max(0, nowMs - Date.parse(iso));
  if (ago < MINUTE) return { value: 0, unit: 'second' };
  if (ago < HOUR) return { value: -Math.floor(ago / MINUTE), unit: 'minute' };
  if (ago < DAY) return { value: -Math.floor(ago / HOUR), unit: 'hour' };
  if (ago < 30 * DAY) return { value: -Math.floor(ago / DAY), unit: 'day' };
  return { value: -Math.floor(ago / (30 * DAY)), unit: 'month' };
}
