/**
 * One thing worth a look in how the app ran, and what the rules that find them share.
 * Pure: no DOM, no Svelte.
 */
import type { Level } from './performance-rules';
import type { Moment, StallPart } from './report-performance';
import type { Row } from './timeline-correlator';

/** In the order they are told when they cost the same: what a person feels the most, first. */
export const FINDING_KINDS = [
  'freeze',
  'tap',
  'scroll',
  'screen',
  'animation',
  'chain',
  'repeated',
  'request',
  'memory',
  'start',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export type Finding = {
  kind: FindingKind;
  level: Exclude<Level, 'good'>;
  /** Where the worst of them is in the replay; below zero, before the first event. */
  tMs: number;
  /** How long it went on from there: the replay shows it if it holds some of that. */
  ms: number;
  /**
   * How bad the worst was. Milliseconds, except in `scroll` and `animation` (milliseconds lost in each
   * second of movement), `memory` (megabytes it grew) and `repeated` (how many requests). A `chain`
   * has how long all of its requests took together.
   */
  value: number;
  route: string | null;
  /** Each time it happened, in order; the worst is one of them. */
  moments: readonly Moment[];
  /** What the app was doing meanwhile; in a `scroll` or an `animation`, for most of what was lost. */
  part?: StallPart;
  /** How what a `scroll` or an `animation` lost is split, in percent, the largest first. */
  shares?: readonly { part: StallPart; percent: number }[];
  /** A `freeze` while a list was moving. */
  scrolling?: boolean;
  /** How long a `scroll` or an `animation` was moving, and how much of that it lost. */
  movingMs?: number;
  lostMs?: number;
  /** The other screens where a `scroll` or an `animation` lost time in the same way, the worst first. */
  elsewhere?: readonly { route: string | null; lostMs: number }[];
  /** The requests of a `chain`, in order: the first of those alike, with how many in a row. */
  requests?: readonly { request: Row; times: number }[];
  /** The last tap or change of screen before it. */
  before?: Row;
  /** The request it is about; in a `freeze`, the one that had just been answered. */
  request?: Row;
  /** `repeated`: whether all of them asked for exactly the same thing. */
  same?: boolean;
};

/** Something this long before a moment came "just before" it. */
export const JUST_BEFORE_MS = 1000;

/** The phone stamps a touch, its event and the pictures one by one: this far apart is the same. */
export const SAME_MOMENT_MS = 60;

/** The last tap or change of screen up to `tMs`, if it was just before. */
export function justBefore(rows: readonly Row[], tMs: number): Row | undefined {
  return rows.findLast(
    ({ event }) =>
      (event.kind === 'tap' || event.kind === 'navigation') &&
      event.tMs <= tMs + SAME_MOMENT_MS &&
      tMs - event.tMs <= JUST_BEFORE_MS
  );
}

/** The items under each key, in the order the keys first came. */
export function grouped<T>(items: readonly T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()];
}

export const sumOf = <T>(items: readonly T[], of: (item: T) => number): number =>
  items.reduce((sum, item) => sum + of(item), 0);

export const worstBy = <T>(items: readonly T[], of: (item: T) => number): T | undefined =>
  items.reduce<T | undefined>((a, b) => (a === undefined || of(b) > of(a) ? b : a), undefined);
