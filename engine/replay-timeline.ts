/**
 * Time in a replay. Events and replay frames share one clock (`tMs`); an MP4 has its own
 * (`vMs`), where idle pauses are shortened. Each frame of the MP4 pairs both, so any moment maps
 * to the other clock by straight lines between frames.
 * Pure: no DOM, no Svelte.
 */

export type TimePoint = { tMs: number; vMs: number };

/**
 * The frames ready to interpolate: in `tMs` order, with `vMs` never going back (a broken pair
 * would make a later moment play earlier in the video).
 */
export function timeMap(frames: readonly TimePoint[]): TimePoint[] {
  const sorted = [...frames].sort((a, b) => a.tMs - b.tMs);
  let last = 0;
  return sorted.map(({ tMs, vMs }) => {
    last = Math.max(last, vMs);
    return { tMs, vMs: last };
  });
}

/**
 * The pictures of a video in time order, each where it was taken. SDKs up to 0.6.2 gave time 0 to
 * every picture older than the first event. Their video kept the time between one picture and the
 * next, so each one goes back to where it was: before that event, at a negative time.
 */
export function unstacked<T extends TimePoint>(frames: readonly T[]): T[] {
  const out = [...frames].sort((a, b) => a.tMs - b.tMs);
  const stacked = out.filter((frame) => frame.tMs <= 0).length;
  for (let i = Math.min(stacked, out.length - 1) - 1; stacked > 1 && i >= 0; i--) {
    const [frame, after] = [out[i], out[i + 1]];
    if (!frame || !after) continue;
    out[i] = { ...frame, tMs: Math.min(0, after.tMs - Math.max(0, after.vMs - frame.vMs)) };
  }
  return out;
}

function interpolate(
  map: readonly TimePoint[],
  value: number,
  from: keyof TimePoint,
  to: keyof TimePoint
): number {
  const first = map[0];
  const last = map[map.length - 1];
  if (!first || !last) return 0;
  if (value <= first[from]) return first[to];
  for (let i = 1; i < map.length; i++) {
    const a = map[i - 1];
    const b = map[i];
    if (!a || !b || value > b[from]) continue;
    const span = b[from] - a[from];
    // A flat stretch (same value on both ends) maps to its start.
    if (span <= 0) return a[to];
    return a[to] + ((value - a[from]) / span) * (b[to] - a[to]);
  }
  return last[to];
}

/** Where a moment of the report sits in the video, in milliseconds. */
export const videoMsAt = (map: readonly TimePoint[], tMs: number): number =>
  interpolate(map, tMs, 'tMs', 'vMs');

/** Which moment of the report the video shows at `vMs`. */
export const eventMsAt = (map: readonly TimePoint[], vMs: number): number =>
  interpolate(map, vMs, 'vMs', 'tMs');

/** First and last moment the replay covers, on the events' clock. */
export function replaySpan(frames: readonly { tMs: number }[]): { start: number; end: number } {
  if (frames.length === 0) return { start: 0, end: 0 };
  const times = frames.map((frame) => frame.tMs);
  return { start: Math.min(...times), end: Math.max(...times) };
}

/**
 * Index of the picture on screen at `tMs`: the last one taken at or before it, or the first one
 * when `tMs` is earlier than all of them. -1 without pictures.
 */
export function frameAt(frames: readonly { tMs: number }[], tMs: number): number {
  let shown = -1;
  let earliest = -1;
  frames.forEach((frame, i) => {
    const shownAt = frames[shown]?.tMs ?? -Infinity;
    if (frame.tMs <= tMs && frame.tMs >= shownAt) shown = i;
    if (earliest === -1 || frame.tMs < (frames[earliest]?.tMs ?? Infinity)) earliest = i;
  });
  return shown === -1 ? earliest : shown;
}

/** Id of the row closest in time to `tMs`; on a tie, the earlier one. Null without rows. */
export function nearestRowId(
  rows: readonly { id: number; event: { tMs: number } }[],
  tMs: number
): number | null {
  let best: { id: number; gap: number; at: number } | null = null;
  for (const row of rows) {
    const gap = Math.abs(row.event.tMs - tMs);
    if (!best || gap < best.gap || (gap === best.gap && row.event.tMs < best.at)) {
      best = { id: row.id, gap, at: row.event.tMs };
    }
  }
  return best?.id ?? null;
}
