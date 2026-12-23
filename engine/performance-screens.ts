/**
 * How each screen of the app ran, one line per screen however many times the person went back to
 * it. Pure: no DOM, no Svelte.
 */
import { grouped, sumOf } from './finding';
import { visitAt } from './performance-findings';
import {
  answer,
  LEAST_MOVING_MS,
  smoothness,
  wait,
  worstOf,
  type Level,
} from './performance-rules';
import type { Fluency, ReportPerformance } from './report-performance';

/** A measure with how good it is; null when there was nothing to measure. */
export type Graded = { value: number; level: Level } | null;

/** Milliseconds lost in each second of movement, and in all: both decide how good it is. */
export type Stutter = { value: number; lostMs: number; level: Level } | null;

export type ScreenSummary = {
  route: string | null;
  visits: number;
  /** When the person first got there, and how long they stayed that time. */
  tMs: number;
  ms: number;
  level: Level;
  /** Slowest time to its first picture, and to having everything on it. */
  open: Graded;
  ready: Graded;
  /** What was lost of all the movement, and only while a list moved. */
  movement: Stutter;
  scroll: Stutter;
  /** Slowest answer to a tap. */
  tap: Graded;
  /** Longest time it stayed frozen, and how many times it froze. */
  freeze: Graded;
  freezes: number;
  memoryMb: number | null;
};

const most = (values: readonly (number | null)[]): number | null => {
  const known = values.filter((value) => value !== null);
  return known.length ? Math.max(...known) : null;
};

const graded = (value: number | null, rule: (value: number) => Level): Graded =>
  value === null ? null : { value, level: rule(value) };

/** Null when it moved too little to tell. */
function stutter(parts: readonly (Fluency | null)[]): Stutter {
  const movingMs = sumOf(parts, (part) => part?.movingMs ?? 0);
  const lostMs = sumOf(parts, (part) => part?.lostMs ?? 0);
  if (movingMs < LEAST_MOVING_MS) return null;
  const value = Math.round((lostMs * 1000) / movingMs);
  return { value, lostMs, level: smoothness(lostMs, movingMs) };
}

/** The screens, in the order the person first got to them. */
export function screenSummaries(performance: ReportPerformance): ScreenSummary[] {
  return grouped(performance.screens, ({ route }) => String(route)).map((visits) => {
    const stalls = performance.stalls.filter(({ tMs }) => {
      const visit = visitAt(performance, tMs);
      return visit !== null && visits.includes(visit);
    });
    const measures = {
      open: graded(most(visits.map(({ openMs }) => openMs)), answer),
      ready: graded(most(visits.map(({ readyMs }) => readyMs)), wait),
      movement: stutter(visits.map(({ all }) => all)),
      scroll: stutter(visits.map(({ scroll }) => scroll)),
      tap: graded(most(visits.map(({ tapMs }) => tapMs)), answer),
      freeze: graded(most(stalls.map(({ ms }) => ms)), answer),
    };
    return {
      route: visits[0]?.route ?? null,
      visits: visits.length,
      tMs: visits[0]?.tMs ?? 0,
      ms: visits[0]?.ms ?? 0,
      level: worstOf(Object.values(measures).flatMap((measure) => measure?.level ?? [])),
      ...measures,
      freezes: stalls.length,
      memoryMb: most(visits.map(({ memoryMb }) => memoryMb)),
    };
  });
}
