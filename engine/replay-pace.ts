/**
 * When something held the replay back on the phone, as the SDK wrote it: captures that took long,
 * battery saver, heat or little memory. A replay that skips a few seconds because the phone was
 * short of memory must not read as an app that froze. Pure: no DOM, no Svelte.
 */
export const HOLD_REASONS = ['slow', 'battery', 'heat', 'memory'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export type ReplayHold = {
  /** On the clock of the events. */
  tMs: number;
  ms: number;
  why: HoldReason;
  /** Nothing was recorded. When false there were pictures, smaller or fewer. */
  paused: boolean;
  /** Share of the full size of a picture, and the time between two that nothing asked for. */
  scale: number | null;
  everyMs: number | null;
  /** How long the phone was taking for each one, when that is why. */
  tookMs: number | null;
};

const MOST_HOLDS = 60;
const DAY = 86_400_000;

const within = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;

/** Every stretch that can be read, oldest first; what comes from the phone is never trusted. */
export function readPace(value: unknown): ReplayHold[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(-MOST_HOLDS)
    .flatMap((v): ReplayHold[] => {
      if (typeof v !== 'object' || v === null) return [];
      const raw = v as Record<string, unknown>;
      const why = HOLD_REASONS.find((reason) => reason === raw.why);
      const tMs = within(raw.tMs, -DAY, DAY);
      const ms = within(raw.ms, 1, DAY);
      if (!why || tMs === null || ms === null) return [];
      const paused = raw.paused === true;
      return [
        {
          tMs,
          ms,
          why,
          paused,
          scale: paused ? null : within(raw.scale, 0.01, 1),
          everyMs: paused ? null : within(raw.everyMs, 1, DAY),
          tookMs: why === 'slow' ? within(raw.tookMs, 1, DAY) : null,
        },
      ];
    })
    .sort((a, b) => a.tMs - b.tMs);
}

/** The first stretch without pictures between two moments, or the one a single moment falls in. */
export const pauseWithin = (
  holds: readonly ReplayHold[],
  from: number,
  to = from
): ReplayHold | null =>
  holds.find((hold) => hold.paused && hold.tMs <= to && from < hold.tMs + hold.ms) ?? null;
