/**
 * What the replay player draws to explain the report: marks on its bar, chapters per screen,
 * the idle pauses the video shortened, and the steps it jumps between.
 * Pure: no DOM, no Svelte.
 */
import type { Moment } from './report-performance';
import type { SwipeWay } from './report-schema';
import type { Row } from './timeline-correlator';
import { eventMsAt, type TimePoint, videoMsAt } from './replay-timeline';

/** A replay as the bar sees it: its span on the events' clock, and the video's map if any. */
export type ReplayClock = { start: number; end: number; map?: readonly TimePoint[] };

export type GuideMark = {
  rowId: number;
  tMs: number;
  kind: 'tap' | 'fail' | 'screen';
  /** Number over the screenshot, for the last taps only. */
  tapNumber: number | null;
};

export type Chapter = { start: number; end: number; route: string | null };

/** A pause the video shortened: from `start` to `end` on the events' clock. */
export type IdleGap = { start: number; end: number };

/** Pauses shorter than this are not worth saying. */
export const MIN_IDLE_MS = 1500;

/** How long a failure stays on the video after it happens. */
export const FAILURE_SHOWN_MS = 2600;

/** Route names as people read them: `/product/:id?x=1` → `/product/:id`. */
export const routeName = (route: string): string => route.split('?')[0] || route;

const inside = (clock: ReplayClock, tMs: number) => tMs >= clock.start && tMs <= clock.end;

/**
 * Taps, swipes, failures and screen changes inside the replay, in time order. Several swipes the
 * same way with nothing in between are one moment: somebody going down a list.
 */
export function guideMarks(rows: readonly Row[], clock: ReplayClock): GuideMark[] {
  const marks: GuideMark[] = [];
  let going: SwipeWay | undefined;
  for (const row of rows) {
    const { event } = row;
    if (!inside(clock, event.tMs)) continue;
    const kind =
      event.kind === 'tap'
        ? 'tap'
        : row.fail
          ? 'fail'
          : event.kind === 'navigation'
            ? 'screen'
            : null;
    if (!kind) continue;
    const swipe = event.kind === 'tap' ? event.swipe : undefined;
    if (swipe === undefined || swipe !== going) {
      marks.push({ rowId: row.id, tMs: event.tMs, kind, tapNumber: row.tapNumber });
    }
    going = swipe;
  }
  return marks.sort((a, b) => a.tMs - b.tMs);
}

/**
 * One chapter per screen: a navigation opens the next one. The first is the screen the replay
 * starts on (the last route opened before it, or the one the first navigation leaves).
 */
export function chapters(rows: readonly Row[], clock: ReplayClock): Chapter[] {
  let before: string | null = null;
  const moves: { tMs: number; route: string; from: string | null }[] = [];
  for (const { event } of rows) {
    if (event.kind !== 'navigation') continue;
    if (event.tMs < clock.start) before = event.toRoute;
    else if (event.tMs <= clock.end)
      moves.push({ tMs: event.tMs, route: event.toRoute, from: event.fromRoute });
  }
  moves.sort((a, b) => a.tMs - b.tMs);
  const out: Chapter[] = [];
  let at = clock.start;
  let route = before ?? moves[0]?.from ?? null;
  for (const move of moves) {
    if (move.tMs > at) out.push({ start: at, end: move.tMs, route });
    at = move.tMs;
    route = move.route;
  }
  out.push({ start: at, end: clock.end, route });
  return out.map((c) => ({ ...c, route: c.route === null ? null : routeName(c.route) }));
}

/**
 * The chapter the picture on screen belongs to. A screen change is said once a picture taken at
 * or after it shows, so the name under the video never runs ahead of the screen it names.
 */
export function chapterOnScreen(
  parts: readonly Chapter[],
  pictures: readonly { tMs: number }[],
  tMs: number
): Chapter | undefined {
  let shown = -Infinity;
  for (const picture of pictures) {
    if (picture.tMs <= tMs && picture.tMs > shown) shown = picture.tMs;
  }
  // Before the first picture, or without pictures, the moment itself decides.
  const at = shown === -Infinity ? tMs : shown;
  return parts.findLast((part) => part.start <= at) ?? parts[0];
}

/** The pauses the video shortened, by at least `minMs`. Pictures are never shortened. */
export function idleGaps(clock: ReplayClock, minMs = MIN_IDLE_MS): IdleGap[] {
  const map = clock.map ?? [];
  const gaps: IdleGap[] = [];
  for (let i = 1; i < map.length; i++) {
    const a = map[i - 1];
    const b = map[i];
    if (!a || !b) continue;
    if (b.tMs - a.tMs - (b.vMs - a.vMs) >= minMs) gaps.push({ start: a.tMs, end: b.tMs });
  }
  return gaps;
}

/** Where a moment sits on the bar, from 0 to 1: the video's own clock when there is one. */
export function barPosition(clock: ReplayClock, tMs: number): number {
  const map = clock.map;
  const last = map?.[map.length - 1];
  if (map && last && last.vMs > 0) return clamp01(videoMsAt(map, tMs) / last.vMs);
  const span = clock.end - clock.start;
  return span > 0 ? clamp01((tMs - clock.start) / span) : 0;
}

/** The moment at a point of the bar (0 to 1): the inverse of `barPosition`. */
export function momentAtBar(clock: ReplayClock, position: number): number {
  const p = clamp01(position);
  const map = clock.map;
  const last = map?.[map.length - 1];
  if (!map || !last || last.vMs <= 0) return clock.start + p * (clock.end - clock.start);
  return eventMsAt(map, p * last.vMs);
}

/**
 * The step to jump to from `tMs`: the next mark after it, or the last one before it. Taps can
 * be a tenth of a second apart, so only the mark the player stands on counts as the current one.
 */
export function stepFrom(
  marks: readonly GuideMark[],
  tMs: number,
  direction: 1 | -1
): GuideMark | null {
  if (direction === 1) return marks.find((mark) => mark.tMs > tMs + 1) ?? null;
  return marks.findLast((mark) => mark.tMs < tMs - 1) ?? null;
}

/** The failure to show on the video at `tMs`: the latest one in the last few seconds. */
export function failureAt(rows: readonly Row[], tMs: number): Row | null {
  let shown: Row | null = null;
  for (const row of rows) {
    const at = row.event.tMs;
    if (row.fail && at <= tMs && tMs - at <= FAILURE_SHOWN_MS) {
      if (!shown || at >= shown.event.tMs) shown = row;
    }
  }
  return shown;
}

/** How long a freeze stays on the video once the app moves again. */
export const FREEZE_SHOWN_MS = 1500;

/**
 * The freeze to show on the video at `tMs`: the longest of the ones that just happened. Not one
 * that was over before `since`, where the replay began to play: nobody saw it.
 */
export function freezeAt(
  freezes: readonly Moment[],
  tMs: number,
  since = -Infinity
): Moment | null {
  let shown: Moment | null = null;
  for (const freeze of freezes) {
    const over = freeze.tMs + freeze.ms;
    const on = freeze.tMs <= tMs && tMs - over <= FREEZE_SHOWN_MS && over > since;
    if (on && (!shown || freeze.ms > shown.ms)) shown = freeze;
  }
  return shown;
}

/** How long a tap keeps its words on the video; a pause is not announced over them. */
export const TAP_SHOWN_MS = 1200;

/**
 * The idle gap the replay is crossing at `tMs`, if any. A pause usually starts on a tap, so it
 * is announced once that tap's words are gone; its last moment is already action.
 */
export const gapAt = (gaps: readonly IdleGap[], tMs: number): IdleGap | null =>
  gaps.find((gap) => tMs >= gap.start + TAP_SHOWN_MS && tMs < gap.end - 250) ?? null;

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
