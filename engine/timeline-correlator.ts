/**
 * Turns the events of a report into what the viewer paints: rows in order, the last taps
 * numbered, failures marked, a count per view and the first failure (prd.md, RF-08).
 * Pure: no DOM, no Svelte.
 */
import { addressOf } from './http-address';
import {
  isPlacedTap,
  type HttpEvent,
  type LogEvent,
  type PlacedTap,
  type ReportEvent,
} from './report-schema';

/** How many of the last taps are numbered over the screenshot. */
export const NUMBERED_TAPS = 5;

export type ViewId =
  'timeline' | 'network' | 'console' | 'taps' | 'performance' | 'steps' | 'environment';
/** Views that list events; the others are written from them or from the manifest. */
export type CountedView = Exclude<ViewId, 'performance' | 'steps' | 'environment'>;

export type Row = {
  /** Position in the sorted event list; stable key for the row. */
  id: number;
  event: ReportEvent;
  /** A 4xx/5xx or a request that got no answer, an error log or an exception. */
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

/** A request on its way has failed nobody until it keeps them waiting this long. */
const STUCK_MS = 4000;

function isFailedRequest(event: HttpEvent, all: readonly ReportEvent[]): boolean {
  if (event.statusCode !== null) return event.statusCode >= 400;
  if (!event.pending) return true;
  return event.durationMs >= STUCK_MS && !all.some((other) => tookAsLong(other, event));
}

/** A channel the app holds open (a long poll) waited as much before, and was answered. */
const tookAsLong = (other: ReportEvent, event: HttpEvent): boolean =>
  other.kind === 'http' &&
  other.durationMs >= STUCK_MS &&
  other.statusCode !== null &&
  other.statusCode < 400 &&
  addressOf(other.sanitizedUrl) === addressOf(event.sanitizedUrl);

const isFailedLog = (e: LogEvent): boolean => e.level === 'error' || e.stackTrace !== null;

function isFailure(event: ReportEvent, all: readonly ReportEvent[]): boolean {
  if (event.kind === 'http') return isFailedRequest(event, all);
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
    case 'performance':
    case 'steps':
    case 'environment':
      return false;
  }
}

/**
 * Whether a row holds what was typed in the panel's search: a request's method, URL or status,
 * a log's message or stack trace, a screen's route or a touch's element. Case does not count.
 */
export function rowMatches(row: Row, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  const e = row.event;
  const haystack =
    e.kind === 'http'
      ? `${e.method} ${e.sanitizedUrl} ${e.statusCode ?? ''}`
      : e.kind === 'log'
        ? `${e.message}\n${e.stackTrace ?? ''}`
        : e.kind === 'navigation'
          ? e.toRoute
          : (e.targetHint ?? '');
  return haystack.toLowerCase().includes(needle);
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
  // A tap inside a mask has no position, so it gets no marker over the screenshot. A swipe gets
  // none either: what was under the finger is no longer there.
  sorted.forEach((event, id) => {
    if (event.kind === 'tap' && !event.swipe && isPlacedTap(event)) tapIds.push(id);
  });
  const numbered = new Map(
    tapIds.slice(-NUMBERED_TAPS).map((id, position) => [id, position + 1] as const)
  );

  const rows: Row[] = sorted.map((event, id) => ({
    id,
    event,
    fail: isFailure(event, sorted),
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
): { number: number; rowId: number; tap: PlacedTap }[] {
  const out: { number: number; rowId: number; tap: PlacedTap }[] = [];
  for (const row of rows) {
    if (row.event.kind === 'tap' && isPlacedTap(row.event) && row.tapNumber !== null) {
      out.push({ number: row.tapNumber, rowId: row.id, tap: row.event });
    }
  }
  return out;
}
