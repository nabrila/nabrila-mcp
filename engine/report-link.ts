/** Pieces of a report link (`/r/<id>#k=<key>`) that need no browser to read. */

/** The key after `#k=`, or null when the fragment carries none. */
export function keyFromHash(hash: string): string | null {
  const key = new URLSearchParams(hash.replace(/^#/, '')).get('k');
  return key ? key : null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long a phone keeps a report it could not send (`maxAge` in the SDKs' outbox). */
const OUTBOX_DAYS = 7;
/** The id an upload gets (`reportIdOf`): a cut link is mistyped, not on its way. */
const UPLOADED_ID = /^[A-Za-z0-9_-]{22}$/;

/**
 * Whether a link that finds no report may still be waiting for it. An SDK that shows the link at
 * Send adds when it was sent, `&at=<Unix seconds>`, to the fragment: like the key, it never
 * reaches the server. It counts for the 7 days a phone keeps a report it could not send, and a
 * phone's clock may run up to a day ahead. A link without it is not waiting for anything.
 */
export function mayStillArrive(id: string, hash: string, nowMs: number): boolean {
  const at = new URLSearchParams(hash.replace(/^#/, '')).get('at') ?? '';
  if (!UPLOADED_ID.test(id) || !/^\d{10}$/.test(at)) return false;
  const age = nowMs - Number(at) * 1000;
  return age > -DAY && age < OUTBOX_DAYS * DAY;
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
