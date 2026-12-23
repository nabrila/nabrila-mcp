/**
 * Requests that took long or went out again and again, read from the events of the report: the
 * SDK sends nothing more for this. Pure: no DOM, no Svelte.
 */
import { grouped, justBefore, worstBy, type Finding } from './finding';
import { addressOf } from './http-address';
import { wait } from './performance-rules';
import type { HttpEvent } from './report-schema';
import type { Row } from './timeline-correlator';
import { startOf } from './timeline-story';

/** Requests that leave within this time of the first go together. */
const BURST_MS = 2000;

/** This many times the same request, or requests that only differ in an id, is worth a look. */
const SAME_TIMES = 3;
const ALIKE_TIMES = 5;

/** From this many on Sentry calls it a problem too ("N+1 API Calls"). */
const MANY_TIMES = 10;

/** A request that leaves this soon after an answer was waiting for it. */
const HANDOVER_MS = 60;

/** Fewer than this are not a chain, and neither is one that a single request makes long. */
const CHAIN_TIMES = 3;
const ONE_ALONE = 0.6;

type RequestRow = Row & { event: HttpEvent };
const requestsOf = (rows: readonly Row[]): RequestRow[] =>
  rows.filter((row): row is RequestRow => row.event.kind === 'http');

/** Slow requests, the same address told once. */
export function slowRequests(rows: readonly Row[]): Finding[] {
  const slow = requestsOf(rows).filter(({ event }) => wait(event.durationMs) !== 'good');
  return grouped(slow, ({ event }) => `${event.method} ${addressOf(event.sanitizedUrl)}`).flatMap(
    (group): Finding[] => {
      const request = worstBy(group, ({ event }) => event.durationMs);
      if (!request) return [];
      const tMs = startOf(request.event);
      const before = justBefore(rows, tMs);
      return [
        {
          kind: 'request',
          level: wait(request.event.durationMs) === 'poor' ? 'poor' : 'fair',
          tMs,
          ms: request.event.durationMs,
          value: Math.round(request.event.durationMs),
          route: null,
          moments: group.map(({ event }) => ({ tMs: startOf(event), ms: event.durationMs })),
          request,
          ...(before && { before }),
        },
      ];
    }
  );
}

/**
 * Requests that went one after another, each when the one before was answered: together they take
 * as long as all of them. Sentry looks for the same ("Consecutive HTTP"). `routeAt` tells the screen.
 */
export function chainedRequests(
  rows: readonly Row[],
  routeAt: (tMs: number) => string | null
): Finding[] {
  return chainsOf(requestsOf(rows)).flatMap((chain): Finding[] => {
    const [request] = chain;
    const last = chain.at(-1);
    if (!request || !last || chain.length < CHAIN_TIMES) return [];
    const tMs = startOf(request.event);
    const value = Math.round(last.event.tMs - tMs);
    const longest = Math.max(...chain.map(({ event }) => event.durationMs));
    const level = wait(value);
    if (level === 'good' || longest > value * ONE_ALONE) return [];
    const nameOf = ({ event }: RequestRow) => `${event.method} ${addressOf(event.sanitizedUrl)}`;
    const requests: { request: RequestRow; times: number }[] = [];
    for (const one of chain) {
      const same = requests.at(-1);
      if (same && nameOf(same.request) === nameOf(one)) same.times++;
      else requests.push({ request: one, times: 1 });
    }
    const before = justBefore(rows, tMs);
    return [
      {
        kind: 'chain',
        level,
        tMs,
        ms: value,
        value,
        route: routeAt(tMs),
        moments: [],
        request,
        requests,
        ...(before && { before }),
      },
    ];
  });
}

/** The requests, each next to the one that left when it was answered: with no answer, none did. */
function chainsOf(requests: readonly RequestRow[]): RequestRow[][] {
  const chains: RequestRow[][] = [];
  const inOrder = [...requests].sort((a, b) => startOf(a.event) - startOf(b.event));
  for (const row of inOrder) {
    const follows = (chain: RequestRow[]) => {
      const last = chain.at(-1)?.event;
      if (!last || last.statusCode === null) return false;
      const since = startOf(row.event) - last.tMs;
      // The phone rounds to the millisecond: it may seem to leave a little before.
      return since >= -2 && since <= HANDOVER_MS;
    };
    const chain = chains.findLast(follows);
    if (chain) chain.push(row);
    else chains.push([row]);
  }
  return chains;
}

/**
 * Reads of the same thing, or of one item after another, that went out almost together. Those of a
 * chain are told there.
 */
export function repeatedRequests(rows: readonly Row[], chains: readonly Finding[] = []): Finding[] {
  // Only reads: a second POST may be the person trying again.
  const reads = requestsOf(rows).filter(({ event }) => event.method === 'GET');
  const alike = grouped(reads, ({ event }) => addressOf(event.sanitizedUrl));
  return alike.flatMap((group): Finding[] => {
    const burst = longestBurst(group);
    const [first] = burst;
    if (!first) return [];
    const times = grouped(burst, ({ event }) => event.sanitizedUrl);
    const most = worstBy(times, (one) => one.length) ?? [];
    const same = most.length >= SAME_TIMES && most.length * 2 > burst.length;
    const told = same ? most : burst;
    if (told.length < (same ? SAME_TIMES : ALIKE_TIMES)) return [];
    const request = told[0] ?? first;
    const tMs = startOf(request.event);
    const chained = (one: Finding) => tMs >= one.tMs && tMs < one.tMs + one.value;
    if (!same && chains.some(chained)) return [];
    const before = justBefore(rows, tMs);
    return [
      {
        kind: 'repeated',
        level: told.length >= MANY_TIMES ? 'poor' : 'fair',
        tMs,
        ms: 0,
        value: told.length,
        route: null,
        moments: [],
        same,
        request,
        ...(before && { before }),
      },
    ];
  });
}

/** The most requests that left within `BURST_MS` of the first of them. */
function longestBurst(group: readonly RequestRow[]): RequestRow[] {
  const sorted = [...group].sort((a, b) => startOf(a.event) - startOf(b.event));
  let best: RequestRow[] = [];
  sorted.forEach((first, i) => {
    const from = startOf(first.event);
    const burst = sorted.slice(i).filter(({ event }) => startOf(event) - from < BURST_MS);
    if (burst.length > best.length) best = burst;
  });
  return best;
}
