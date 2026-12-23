/**
 * How the app moved between two pictures of a replay, as the phone measured it: the path of each
 * finger, how far each list scrolled, and how screens, sheets and dialogs came and went. The
 * phone sends points; what happens between two of them is a straight line.
 * Pure: no DOM, no Svelte.
 */

/** Values over time: `columns[c][i]` is value `c` at `times[i]` (ms on the report's clock). */
export type Series = { times: readonly number[]; columns: readonly (readonly number[])[] };

/** Parts of the screen, from 0 to 1. */
export type Box = { x: number; y: number; width: number; height: number };

/** A finger: `x` and `y`, parts of the screen. */
export type TouchPath = Series;

/** A list on the move. The offset grows as its content goes up or left; 1 is a whole screen. */
export type ListScroll = {
  id: number;
  axis: 'x' | 'y';
  /** The part of it on view as it starts to move. */
  box: Box;
  offset: Series;
  /** The closest list that carries this one along and also moved, by its number. */
  inside: number | null;
};

/** Something that came in over a screen, or left it: `x`, `y`, `scale` and `opacity` over time. */
export type ScreenMove = {
  way: 'in' | 'out';
  /** What moves, where it rests: the whole screen for a page, a part of it for a sheet. */
  box: Box;
  top: Series;
  under: Series | null;
  /** How dark the screen below gets, 0 to 1. */
  dim: Series | null;
};

export type ReplayMotion = { touches: TouchPath[]; lists: ListScroll[]; moves: ScreenMove[] };

/** The phone sends up to 12 000 numbers; anything longer was not made by it. */
const MAX_NUMBERS = 24_000;
/** Days of report, or thousands of screens away: no phone gets there, and sums stay finite. */
const FAR = 1e9;
const LENGTH = 1 / 10_000;
const PART = 1 / 1000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Null when absent or unreadable: the pictures still play. */
export function readMotion(value: unknown): ReplayMotion | null {
  if (!isObj(value)) return null;
  let room = MAX_NUMBERS;
  /** `[t, v0, …, Δt, Δv0, …]` → a series; null when it is not one, or there is no room left. */
  const series = (raw: unknown, units: readonly number[]): Series | null => {
    const step = units.length + 1;
    if (!Array.isArray(raw) || raw.length < step || raw.length % step !== 0) return null;
    if (raw.length > room) return null;
    room -= raw.length;
    const times: number[] = [];
    const columns: number[][] = units.map(() => []);
    const at = Array.from({ length: step }, () => 0);
    for (let i = 0; i < raw.length; i += step) {
      for (let c = 0; c < step; c++) {
        const add: unknown = raw[i + c];
        if (typeof add !== 'number') return null;
        const sum = (at[c] ?? 0) + add;
        // Also false for what is not a number.
        if (!(Math.abs(sum) <= FAR)) return null;
        at[c] = sum;
      }
      if (i > 0 && (raw[i] as number) < 0) return null;
      times.push(at[0] ?? 0);
      units.forEach((unit, c) => columns[c]?.push((at[c + 1] ?? 0) * unit));
    }
    return { times, columns };
  };
  const list = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw.slice(-500) : []);

  const moves = list(value.moves).flatMap((raw): ScreenMove[] => {
    if (!isObj(raw) || (raw.way !== 'in' && raw.way !== 'out')) return [];
    const box = readBox(raw.box);
    const place = [LENGTH, LENGTH, PART, PART];
    const top = series(raw.top, place);
    if (!box || !top) return [];
    return [
      { way: raw.way, box, top, under: series(raw.under, place), dim: series(raw.dim, [PART]) },
    ];
  });
  const lists = list(value.scrolls).flatMap((raw): ListScroll[] => {
    if (!isObj(raw) || (raw.axis !== 'x' && raw.axis !== 'y')) return [];
    const box = readBox(raw.box);
    const offset = series(raw.points, [LENGTH]);
    if (!box || !offset || typeof raw.id !== 'number') return [];
    const inside = typeof raw.in === 'number' && raw.in !== raw.id ? raw.in : null;
    return [{ id: raw.id, axis: raw.axis, box, offset, inside }];
  });
  const touches = list(value.touches).flatMap((raw) => series(raw, [LENGTH, LENGTH]) ?? []);
  const byStart = (a: Series, b: Series) => startOf(a) - startOf(b);
  if (!moves.length && !lists.length && !touches.length) return null;
  return {
    touches: touches.sort(byStart),
    lists: lists.sort((a, b) => byStart(a.offset, b.offset)),
    moves: moves.sort((a, b) => byStart(a.top, b.top)),
  };
}

function readBox(raw: unknown): Box | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const sides = raw.filter((v): v is number => typeof v === 'number' && Math.abs(v) <= 40_000);
  const [x = 0, y = 0, width = 0, height = 0] = sides.map((v) => v * LENGTH);
  return sides.length === 4 && width > 0 && height > 0 ? { x, y, width, height } : null;
}

export const startOf = (series: Series): number => series.times[0] ?? 0;
export const endOf = (series: Series): number => series.times[series.times.length - 1] ?? 0;

/** When its values really change: a rest in the middle splits it in two. */
export function stretchesOf({ times, columns }: Series): [from: number, to: number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < times.length; i++) {
    if (columns.every((values) => values[i] === values[i - 1])) continue;
    const [from, to] = [times[i - 1] ?? 0, times[i] ?? 0];
    const last = out.at(-1);
    if (last?.[1] === from) last[1] = to;
    else out.push([from, to]);
  }
  return out;
}

/** Value `column` at `tMs`: a straight line between two points, and still before and after them. */
export function valueAt(series: Series, column: number, tMs: number): number {
  const { times } = series;
  const values = series.columns[column] ?? [];
  let low = 0;
  let high = times.length - 1;
  if (high < 0) return 0;
  if (tMs <= (times[0] ?? 0)) return values[0] ?? 0;
  if (tMs >= (times[high] ?? 0)) return values[high] ?? 0;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((times[middle] ?? 0) <= tMs) low = middle;
    else high = middle;
  }
  const from = times[low] ?? 0;
  const span = (times[high] ?? 0) - from;
  const start = values[low] ?? 0;
  return span <= 0 ? start : start + ((tMs - from) / span) * ((values[high] ?? 0) - start);
}
