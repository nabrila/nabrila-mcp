/**
 * The timeline told as a story: one chapter per screen, what happened after each touch drawn
 * under it, and the quiet moments said out loud. Pure: no DOM, no Svelte.
 *
 * Nothing is claimed as a cause. A request or a log goes under a touch only because it started
 * right after it, on the same screen, with no silence in between.
 */
import { wentBack, type ReportEvent } from './report-schema';
import type { Row } from './timeline-correlator';

/** A silence this long is said in the story; shorter ones are just the pace of a person. */
export const STORY_GAP_MS = 3000;

/** A request or a log that starts this soon after a touch is drawn under it. */
export const AFTER_TOUCH_MS = 2000;

export type StoryItem =
  | {
      kind: 'screen';
      key: string;
      /** The navigation that opened it; null for the screen the window started on. */
      row: Row | null;
      route: string;
      back: boolean;
    }
  | { kind: 'gap'; key: string; ms: number }
  | {
      kind: 'event';
      key: string;
      row: Row;
      /** Started right after the touch above it. */
      nested: boolean;
      /** The same log said again right after: shown once, with how many times. */
      times?: number;
      /** Ids of the rows folded into this one, so the replay's moment still finds it. */
      folded?: number[];
    };

/** When an event began: a request is written when its answer arrives, so it began earlier. */
export const startOf = (event: ReportEvent): number =>
  event.kind === 'http' ? Math.max(0, event.tMs - Math.max(0, event.durationMs)) : event.tMs;

/** In the order things began; ties keep the order they were recorded in. */
const byStart = (rows: readonly Row[]): Row[] =>
  [...rows].sort((a, b) => startOf(a.event) - startOf(b.event) || a.id - b.id);

/**
 * `group` tells the whole story (the full timeline). Without it, a filtered view (network,
 * console, taps, only errors) is listed as is, in the order things began.
 */
export function timelineStory(rows: readonly Row[], group: boolean): StoryItem[] {
  const sorted = byStart(rows);
  if (!group) {
    return foldRepeats(
      sorted.map((row) => ({ kind: 'event', key: `e${row.id}`, row, nested: false }))
    );
  }

  const items: StoryItem[] = [];
  const firstNav = sorted.find((row) => row.event.kind === 'navigation');
  const opening = firstNav?.event.kind === 'navigation' ? firstNav.event.fromRoute : null;
  const first = sorted[0];
  // The screen the window starts on, when the first thing that happens is not opening one.
  if (opening && first && first.event.kind !== 'navigation') {
    items.push({ kind: 'screen', key: 's-start', row: null, route: opening, back: false });
  }

  let touchAt: number | null = null;
  let quietSince: number | null = null;
  for (const row of sorted) {
    const { event } = row;
    const start = startOf(event);
    if (quietSince !== null && start - quietSince >= STORY_GAP_MS) {
      items.push({ kind: 'gap', key: `g${row.id}`, ms: start - quietSince });
      touchAt = null;
    }
    quietSince = Math.max(quietSince ?? 0, event.tMs);

    if (event.kind === 'navigation') {
      items.push({
        kind: 'screen',
        key: `s${row.id}`,
        row,
        route: event.toRoute,
        back: wentBack(event),
      });
      touchAt = null;
      continue;
    }
    if (event.kind === 'tap') touchAt = event.tMs;
    const nested = event.kind !== 'tap' && touchAt !== null && start - touchAt <= AFTER_TOUCH_MS;
    items.push({ kind: 'event', key: `e${row.id}`, row, nested });
  }
  return foldRepeats(items);
}

/** Each folded row's id to the id of the row that shows it. */
export function foldedHolders(items: readonly StoryItem[]): Map<number, number> {
  const holders = new Map<number, number>();
  for (const item of items) {
    if (item.kind !== 'event') continue;
    for (const id of item.folded ?? []) holders.set(id, item.row.id);
  }
  return holders;
}

/**
 * A log line repeated back to back (a layout overflow on every frame, a retry loop) is told
 * once with its count, as a browser console does. Only lines without a stack trace fold: each
 * trace may point somewhere else.
 */
export function foldRepeats(items: readonly StoryItem[]): StoryItem[] {
  const out: StoryItem[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (
      item.kind === 'event' &&
      last?.kind === 'event' &&
      last.nested === item.nested &&
      sameLine(last.row.event, item.row.event)
    ) {
      out[out.length - 1] = {
        ...last,
        times: (last.times ?? 1) + 1,
        folded: [...(last.folded ?? []), item.row.id],
      };
      continue;
    }
    out.push(item);
  }
  return out;
}

const sameLine = (a: ReportEvent, b: ReportEvent): boolean =>
  a.kind === 'log' &&
  b.kind === 'log' &&
  a.stackTrace === null &&
  b.stackTrace === null &&
  a.level === b.level &&
  a.message === b.message;
