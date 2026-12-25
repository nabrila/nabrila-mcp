/**
 * What deserves a look in how the app ran: where, when, how bad and what was going on. It says
 * what came just before, never that it caused it: nothing is guessed (prd.md, RF-08).
 * Pure: no DOM, no Svelte.
 */
import {
  FINDING_KINDS,
  grouped,
  justBefore,
  JUST_BEFORE_MS,
  SAME_MOMENT_MS,
  sumOf,
  worstBy,
  type Finding,
  type FindingKind,
} from './finding';
import {
  answer,
  LEAST_MOVING_MS,
  smoothness,
  start as startLevel,
  wait,
  worstOf,
  type Level,
} from './performance-rules';
import {
  STALL_PARTS,
  type ReportPerformance,
  type ScreenVisit,
  type Stall,
  type StallPart,
} from './report-performance';
import { chainedRequests, repeatedRequests, slowRequests } from './request-findings';
import type { Row } from './timeline-correlator';
import { startOf } from './timeline-story';

/** An answer this long before a freeze had just arrived. */
const JUST_ANSWERED_MS = 300;

/** The phone rounds each time to the millisecond, so two that touch may seem to miss. */
const ROUNDING_MS = 2;

/** Growing this much, in MB, while the report was recorded. */
const MEMORY_GROWTH_MB = 200;

const MOST = 12;

/** In percent: what is behind this much of the time lost is behind most of it. */
const MOSTLY = 60;

/** In percent: a smaller share of the time lost points nowhere. */
const LEAST_SHARE = 15;

const isBad = (level: Level): level is Finding['level'] => level !== 'good';

/**
 * The findings, the worst first. `rows` are the events of the report, as `correlate` gives them.
 * Without measures of the phone, what the requests alone tell is still there.
 */
export function findings(performance: ReportPerformance | null, rows: readonly Row[]): Finding[] {
  const chains = chainedRequests(rows, (tMs) => (performance ? routeAt(performance, tMs) : null));
  const asked = [...chains, ...repeatedRequests(rows, chains)];
  if (!performance) return sorted([...asked, ...slowRequests(rows)]);
  const taps = slowTaps(performance, rows);
  const told = new Set(taps.flatMap(({ stalls }) => stalls));
  const screens = slowScreens(performance, rows);
  const waited = new Set(screens.flatMap(({ request }) => (request ? [request.id] : [])));
  return sorted([
    ...freezes(
      performance,
      rows,
      performance.stalls.filter((stall) => !told.has(stall))
    ),
    ...taps.map(({ finding }) => finding),
    ...movement(performance),
    ...screens,
    ...asked,
    ...slowRequests(rows).filter(({ request }) => !request || !waited.has(request.id)),
    ...memory(performance),
    ...slowStart(performance),
  ]);
}

const sorted = (all: Finding[]): Finding[] => all.sort(worstFirst).slice(0, MOST);

/** Worth a look, but nobody feels them: the app may do both and still run smoothly. */
const UNFELT: readonly FindingKind[] = ['repeated', 'memory'];

/** The time a finding tells: what a movement lost, or how long the rest took. */
const timeOf = ({ kind, value, lostMs }: Finding): number =>
  UNFELT.includes(kind) ? 0 : (lostMs ?? value);

/** What is bad for what it is goes first, and then the longest: as the color and the time say. */
function worstFirst(a: Finding, b: Finding): number {
  const place = ({ kind }: Finding) => FINDING_KINDS.indexOf(kind);
  return (
    Number(b.level === 'poor') - Number(a.level === 'poor') ||
    timeOf(b) - timeOf(a) ||
    place(a) - place(b)
  );
}

/** The screen on view at that moment. */
export function visitAt(performance: ReportPerformance, tMs: number): ScreenVisit | null {
  return performance.screens.findLast((visit) => visit.tMs <= tMs + SAME_MOMENT_MS) ?? null;
}

const routeAt = (performance: ReportPerformance, tMs: number) =>
  visitAt(performance, tMs)?.route ?? null;

function freezes(
  performance: ReportPerformance,
  rows: readonly Row[],
  stalls: readonly Stall[]
): Finding[] {
  const routeOf = (stall: Stall) => routeAt(performance, stall.tMs);
  const keyOf = (stall: Stall) => `${stall.part} ${stall.scroll} ${routeOf(stall)}`;
  return grouped(stalls, keyOf).flatMap((group) => {
    const worst = worstBy(group, ({ ms }) => ms);
    if (!worst) return [];
    const request = rows.findLast(
      ({ event }) =>
        event.kind === 'http' &&
        event.statusCode !== null &&
        !event.pending &&
        event.tMs <= worst.tMs + SAME_MOMENT_MS &&
        worst.tMs - event.tMs <= JUST_ANSWERED_MS
    );
    const before = justBefore(rows, worst.tMs);
    return [
      {
        kind: 'freeze',
        level: isPoor(answer(worst.ms)),
        tMs: worst.tMs,
        ms: worst.ms,
        value: worst.ms,
        route: routeOf(worst),
        moments: group,
        part: worst.part,
        scrolling: worst.scroll,
        ...(before && { before }),
        ...(request && { request }),
      },
    ];
  });
}

/** What was already found bad is never better than fair. */
const isPoor = (level: Level): Finding['level'] => (level === 'poor' ? 'poor' : 'fair');

/** Taps the app was slow to answer, with the freezes the person waited through. */
function slowTaps(
  performance: ReportPerformance,
  rows: readonly Row[]
): { finding: Finding; stalls: Stall[] }[] {
  const slow = performance.taps
    .filter(({ ms }) => isBad(answer(ms)))
    .map((tap) => ({
      ...tap,
      // The event is of when the finger came down; the measure begins when it left.
      row: rows.findLast(
        ({ event }) =>
          event.kind === 'tap' &&
          event.tMs <= tap.tMs + SAME_MOMENT_MS &&
          event.tMs >= tap.tMs - JUST_BEFORE_MS
      ),
      route: visitBefore(performance, tap.tMs)?.route ?? null,
      stalls: performance.stalls.filter(
        (stall) => stall.tMs >= tap.tMs - SAME_MOMENT_MS && stall.tMs < tap.tMs + tap.ms
      ),
    }));
  const targetOf = (row: Row | undefined) =>
    row?.event.kind === 'tap' ? row.event.targetHint : null;
  return grouped(slow, ({ row, route }) => `${route} ${targetOf(row)}`).flatMap((group) => {
    const worst = worstBy(group, ({ ms }) => ms);
    if (!worst) return [];
    const part = worstBy(worst.stalls, ({ ms }) => ms)?.part;
    const finding: Finding = {
      kind: 'tap',
      level: isPoor(answer(worst.ms)),
      tMs: worst.tMs,
      ms: worst.ms,
      value: worst.ms,
      route: worst.route,
      moments: group.map(({ tMs, ms }) => ({ tMs, ms })),
      ...(part && { part }),
      ...(worst.row && { before: worst.row }),
    };
    return [{ finding, stalls: group.flatMap(({ stalls }) => stalls) }];
  });
}

/** The screen a tap landed on, not the one it opened. */
const visitBefore = (performance: ReportPerformance, tMs: number): ScreenVisit | null =>
  performance.screens.findLast((visit) => visit.tMs < tMs) ?? performance.screens[0] ?? null;

/**
 * Lists and animations that did not run smoothly. Freezes are told on their own: this is what is
 * still lost without them, picture after picture. Screens that lose it in the same way are told
 * together, for a phone that is slow everywhere not to bury everything else.
 */
function movement(performance: ReportPerformance): Finding[] {
  const rough = grouped(performance.screens, ({ route }) => String(route)).flatMap((visits) =>
    (['scroll', 'animation'] as const).flatMap((kind) => roughly(performance, visits, kind))
  );
  const alike = ({ kind, part, shares }: Finding) => `${kind} ${part} ${shares?.[0]?.part}`;
  return grouped(rough, alike).flatMap((group): Finding[] => {
    const [worst, ...others] = group.sort(worstFirst);
    if (!worst) return [];
    const elsewhere = others.map(({ route, lostMs = 0 }) => ({ route, lostMs }));
    return [{ ...worst, ...(elsewhere.length && { elsewhere }) }];
  });
}

/** The screen a freeze kept from being drawn: the one on view when it ended. */
const heldFrom = (performance: ReportPerformance, { tMs, ms }: Stall): ScreenVisit | undefined =>
  performance.screens.findLast((visit) => visit.tMs <= tMs + ms + ROUNDING_MS);

/** What a freeze took from the movement of its screen: how late the picture that waited came. */
function heldMs({ late }: ReportPerformance, { tMs, ms }: Stall): number {
  const inside = late.filter((one) => one.tMs >= tMs - ROUNDING_MS && one.tMs <= tMs + ms);
  return Math.min(ms, worstBy(inside, (one) => one.ms)?.ms ?? ms);
}

/** How roughly the lists, or everything else, moved in the visits to one screen. */
function roughly(
  performance: ReportPerformance,
  visits: readonly ScreenVisit[],
  kind: 'scroll' | 'animation'
): Finding[] {
  const inList = kind === 'scroll';
  const lostIn: Record<StallPart, number> = { build: 0, raster: 0, busy: 0 };
  const parts = visits.map((visit) => {
    const { all, scroll } = visit;
    const of = (key: 'movingMs' | 'lostMs') =>
      inList ? (scroll?.[key] ?? 0) : all[key] - (scroll?.[key] ?? 0);
    const frozen = performance.stalls
      .filter((stall) => stall.held && stall.scroll === inList)
      .filter((stall) => heldFrom(performance, stall) === visit)
      .map((stall) => ({ part: stall.part, ms: heldMs(performance, stall) }));
    for (const part of STALL_PARTS) {
      const list = scroll?.lostIn[part] ?? 0;
      lostIn[part] += inList ? list : (all.lostIn[part] ?? 0) - list;
    }
    for (const { part, ms } of frozen) lostIn[part] -= ms;
    const lostMs = Math.max(0, of('lostMs') - sumOf(frozen, ({ ms }) => ms));
    return { tMs: visit.tMs, ms: visit.ms, movingMs: of('movingMs'), lostMs };
  });
  const movingMs = sumOf(parts, (part) => part.movingMs);
  const lostMs = sumOf(parts, (part) => part.lostMs);
  const worst = worstBy(parts, (part) => part.lostMs);
  if (movingMs < LEAST_MOVING_MS || !worst) return [];
  const level = smoothness(lostMs, movingMs);
  if (!isBad(level)) return [];
  const shares = STALL_PARTS.map((part) => ({
    part,
    percent: Math.min(100, Math.round((lostIn[part] * 100) / lostMs)),
  }))
    .filter(({ percent }) => percent >= LEAST_SHARE)
    .sort((a, b) => b.percent - a.percent);
  const part = shares.find(({ percent }) => percent >= MOSTLY)?.part;
  return [
    {
      kind,
      level,
      tMs: worst.tMs,
      ms: worst.ms,
      value: Math.round((lostMs * 1000) / movingMs),
      route: visits[0]?.route ?? null,
      moments: [],
      movingMs,
      lostMs,
      ...(part && { part }),
      ...(shares.length && { shares }),
    },
  ];
}

/**
 * Screens that took long to have everything on them, with the request they waited for if one alone
 * was most of the wait.
 */
function slowScreens({ screens }: ReportPerformance, rows: readonly Row[]): Finding[] {
  const slow = screens.filter(({ readyMs }) => readyMs !== null && isBad(wait(readyMs)));
  return grouped(slow, ({ route }) => String(route)).flatMap((visits) => {
    const worst = worstBy(visits, ({ readyMs }) => readyMs ?? 0);
    if (!worst?.readyMs) return [];
    const { readyMs } = worst;
    const ready = worst.tMs + readyMs;
    const longest = worstBy(
      rows.filter(
        ({ event }) =>
          event.kind === 'http' &&
          startOf(event) >= worst.tMs - JUST_BEFORE_MS &&
          event.tMs > worst.tMs &&
          event.tMs <= ready + SAME_MOMENT_MS
      ),
      ({ event }) => (event.kind === 'http' ? event.durationMs : 0)
    );
    const request =
      longest?.event.kind === 'http' && longest.event.durationMs * 2 >= readyMs ? longest : null;
    return [
      {
        kind: 'screen',
        level: isPoor(wait(readyMs)),
        tMs: worst.tMs,
        ms: readyMs,
        value: readyMs,
        route: worst.route,
        moments: visits.map(({ tMs, readyMs }) => ({ tMs, ms: readyMs ?? 0 })),
        ...(request && { request }),
      },
    ];
  });
}

/** Memory that only went up, and a lot, while the report was recorded. */
function memory({ phone }: ReportPerformance): Finding[] {
  const samples = phone.flatMap(({ tMs, memoryMb }) =>
    memoryMb === null ? [] : [{ tMs, memoryMb }]
  );
  const [first, last] = [samples[0], samples.at(-1)];
  if (!first || !last) return [];
  const value = last.memoryMb - first.memoryMb;
  if (value < MEMORY_GROWTH_MB) return [];
  return [{ kind: 'memory', level: 'fair', tMs: last.tMs, ms: 0, value, route: null, moments: [] }];
}

/**
 * The phone keeps only the last screens, so the first of the report may not be the one the app
 * opened on: neither a screen nor a time is said.
 */
function slowStart({ startMs }: ReportPerformance): Finding[] {
  if (startMs === null) return [];
  const level = startLevel(startMs);
  if (!isBad(level)) return [];
  return [{ kind: 'start', level, tMs: 0, ms: 0, value: startMs, route: null, moments: [] }];
}

/** What was going on with the phone or the build that makes these measures worse than usual. */
export type Condition = 'debug' | 'low-end' | 'hot' | 'power-save' | 'low-memory';

export function conditions({ build, phoneClass, phone }: ReportPerformance): Condition[] {
  const out: Condition[] = [];
  if (build === 'debug') out.push('debug');
  if (phoneClass === 'low') out.push('low-end');
  if (phone.some(({ heat }) => heat >= 2)) out.push('hot');
  if (phone.some(({ powerSave }) => powerSave)) out.push('power-save');
  if (phone.some(({ lowMemory }) => lowMemory)) out.push('low-memory');
  return out;
}

/** The report in one color: the worst of what the person felt. */
export const verdict = (found: readonly Finding[]): Level =>
  worstOf(found.filter(({ kind }) => !UNFELT.includes(kind)).map(({ level }) => level));
