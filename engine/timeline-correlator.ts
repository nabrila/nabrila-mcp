/**
 * Turns the events of a report into what the viewer paints: rows in order, the last taps
 * numbered, failures marked, a count per view and the first failure (prd.md, RF-08).
 * Pure: no DOM, no Svelte.
 */
import type { HttpEvent, LogEvent, ReportEvent, TapEvent } from './report-schema';

/** How many of the last taps are numbered over the screenshot. */
export const NUMBERED_TAPS = 5;

export type ViewId = 'timeline' | 'network' | 'console' | 'taps' | 'steps' | 'environment';
/** Views that list events; the steps and the environment are written from them. */
export type CountedView = Exclude<ViewId, 'steps' | 'environment'>;

export type Row = {
  /** Position in the sorted event list; stable key for the row. */
  id: number;
  event: ReportEvent;
  /** A 4xx/5xx or a request that never got an answer, an error log or an exception. */
  fail: boolean;
  /** 1-based number over the screenshot; null for every tap but the last few. */
  tapNumber: number | null;
};

export type Correlation = {
  rows: Row[];
  /** Rows in every view that lists events (the environment has none). */
  counts: Record<CountedView, number>;
  /** Failures per view, for the "Only errors" switch. */
  errorCounts: Record<CountedView, number>;
  totalErrors: number;
  /** Row id of the first failure in time, or null when nothing failed. */
  firstFailureId: number | null;
};

export const isFailedRequest = (e: HttpEvent): boolean =>
  e.statusCode === null || e.statusCode >= 400;

export const isFailedLog = (e: LogEvent): boolean => e.level === 'error' || e.stackTrace !== null;

export function isFailure(event: ReportEvent): boolean {
  if (event.kind === 'http') return isFailedRequest(event);
  if (event.kind === 'log') return isFailedLog(event);
  return false;
}

/** Whether a row belongs to a view. */
export function inView(row: Row, view: ViewId): boolean {
  switch (view) {
    case 'timeline':
      return true;
    case 'network':
      return row.event.kind === 'http';
    case 'console':
      return row.event.kind === 'log';
    case 'taps':
      return row.event.kind === 'tap';
    case 'steps':
    case 'environment':
      return false;
  }
}

function viewOf(event: ReportEvent): CountedView | null {
  if (event.kind === 'http') return 'network';
  if (event.kind === 'log') return 'console';
  if (event.kind === 'tap') return 'taps';
  return null;
}

export function correlate(events: readonly ReportEvent[]): Correlation {
  // Stable sort: events with the same tMs keep the order they arrived in.
  const sorted = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.tMs - b.event.tMs || a.index - b.index)
    .map(({ event }) => event);

  const tapIds: number[] = [];
  sorted.forEach((event, id) => {
    if (event.kind === 'tap') tapIds.push(id);
  });
  const numbered = new Map(
    tapIds.slice(-NUMBERED_TAPS).map((id, position) => [id, position + 1] as const)
  );

  const rows: Row[] = sorted.map((event, id) => ({
    id,
    event,
    fail: isFailure(event),
    tapNumber: numbered.get(id) ?? null,
  }));

  const counts: Record<CountedView, number> = {
    timeline: rows.length,
    network: 0,
    console: 0,
    taps: 0,
  };
  const errorCounts: Record<CountedView, number> = { timeline: 0, network: 0, console: 0, taps: 0 };
  for (const row of rows) {
    const view = viewOf(row.event);
    if (view) counts[view] += 1;
    if (row.fail) {
      errorCounts.timeline += 1;
      if (view) errorCounts[view] += 1;
    }
  }

  return {
    rows,
    counts,
    errorCounts,
    totalErrors: errorCounts.timeline,
    firstFailureId: rows.find((row) => row.fail)?.id ?? null,
  };
}

/** The numbered taps, in order, for the markers over the screenshot. */
export function numberedTaps(
  rows: readonly Row[]
): { number: number; rowId: number; tap: TapEvent }[] {
  const out: { number: number; rowId: number; tap: TapEvent }[] = [];
  for (const row of rows) {
    if (row.event.kind === 'tap' && row.tapNumber !== null) {
      out.push({ number: row.tapNumber, rowId: row.id, tap: row.event });
    }
  }
  return out;
}
