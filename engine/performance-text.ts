/**
 * How the app ran, in English, for a coding agent: the prompt of the viewer and the MCP server.
 * Numbers with their limits, where and when, and what came just before each one; never a cause,
 * because the phone does not know it. Pure: no DOM, no Svelte, no messages.
 */
import { sumOf, type Finding } from './finding';
import { conditions, findings, type Condition } from './performance-findings';
import { screenSummaries, type Graded, type Stutter } from './performance-screens';
import type { PhoneClass, ReportPerformance, StallPart } from './report-performance';
import type { HoldReason } from './replay-pace';
import { wentBack, type ReplayMeta } from './report-schema';
import { addressOf } from './http-address';
import { statusText } from './http-text';
import { reproStepText } from './repro-steps';
import { clip, oneLine } from './safe-text';
import type { Row } from './timeline-correlator';

/** What each part of a picture is, in the words of a Flutter or React Native developer. */
const PART_TEXT: Record<StallPart, string> = {
  build:
    'the UI thread was building the screen (Flutter: build, layout, initState; React Native: creating and laying out native views)',
  raster: 'the GPU side was drawing it (shadows, blurs, clips, big images)',
  busy: 'the thread of the app (in React Native, the JavaScript one) was busy with other work (synchronous code: parsing, sorting, rendering, disk)',
};

const CONDITION_TEXT: Record<Condition, string> = {
  debug:
    'This is a debug build, much slower than the one people get: compare screens with each other and do not read these figures as final.',
  'low-end':
    'It is an entry-level phone, by its memory or by what its system says: people with phones like it get what is measured here.',
  hot: 'The phone was hot, and the system slows everything down when it is.',
  'power-save': 'The phone was saving battery, which slows it down.',
  'low-memory': 'The system said it was short of memory.',
};

const PHONE_TEXT: Record<PhoneClass, string> = {
  low: 'entry-level phone',
  normal: 'mid-range phone',
  high: 'high-end phone',
};

const HOLD_TEXT: Record<HoldReason, string> = {
  slow: 'each picture took this phone long',
  battery: 'the phone was saving battery',
  heat: 'the phone was hot',
  memory: 'the phone was short of memory',
};

/** The limits every figure is judged by, so the reader needs no other source. */
const LIMITS_TEXT =
  'Limits (good / poor): frozen or slow to answer a tap 100 / 250 ms · movement 5 / 10 ms lost per second, if 100 / 250 ms were lost in all · screen ready or request 1 / 4 s · app start 2 / 5 s.';

const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 9950 ? 2 : 1)} s`;
const time = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : secs(ms));
const at = (tMs: number) => `t=${(tMs / 1000).toFixed(3)}s`;

/** Said only when some time is below zero: the phone measures since before the first event. */
const EARLY_TEXT = 't=0 is the first event of the report. What is below zero came before it.';

/** The event a finding points at, as one line: `tap "Pay"`, `GET /catalog -> 200 (1.2 MB, 958 ms)`. */
function rowText({ event }: Row): string {
  switch (event.kind) {
    case 'tap':
    case 'navigation': {
      const step =
        event.kind === 'tap'
          ? reproStepText(
              event.swipe
                ? { kind: 'swipe', way: event.swipe, target: event.targetHint, times: 1 }
                : { kind: 'tap', target: event.targetHint, times: 1 }
            )
          : reproStepText({
              kind: 'open',
              route: event.toRoute,
              back: wentBack(event),
              ...(event.system && { system: true }),
            });
      return step.charAt(0).toLowerCase() + step.slice(1);
    }
    case 'http': {
      const size = event.resBytes ? `${Math.round(event.resBytes / 102.4) / 10} KB, ` : '';
      return `${event.method} ${clip(event.sanitizedUrl, 160)} -> ${statusText(event)} (${size}${Math.round(event.durationMs)} ms)`;
    }
    case 'log':
      return event.message;
  }
}

/** `tap on "Pay"`, `swipe up`, or `tap` when it has no name. */
function touched(row: Row | undefined): string {
  if (row?.event.kind !== 'tap') return 'tap';
  const { swipe, targetHint } = row.event;
  return `${swipe ? `swipe ${swipe}` : 'tap'}${targetHint ? ` on "${targetHint}"` : ''}`;
}

function what(finding: Finding): string {
  const { kind, value, before, request, requests = [], scrolling, same } = finding;
  const address = request?.event.kind === 'http' ? request.event.sanitizedUrl : '';
  switch (kind) {
    case 'freeze':
      return `frozen for ${time(value)}${scrolling ? ' while scrolling' : ''}`;
    case 'tap':
      return `${time(value)} to answer the ${touched(before)}`;
    case 'scroll':
    case 'animation': {
      const { lostMs = 0, movingMs = 0 } = finding;
      return `${kind === 'scroll' ? 'scrolling' : 'animations'} lost ${time(lostMs)} in ${secs(movingMs)} of movement (${value} ms per second), freezes aside`;
    }
    case 'screen':
      return `${time(value)} until the screen had everything on it`;
    case 'request': {
      if (request?.event.kind !== 'http') return `${time(value)} to answer a request`;
      const { pending, statusCode } = request.event;
      const how = pending
        ? 'and still waiting when the report was opened'
        : statusCode === null
          ? 'until it ended without an answer'
          : 'to answer';
      return `${time(value)} ${how}: ${rowText(request)}`;
    }
    case 'chain': {
      const count = requests.reduce((sum, { times }) => sum + times, 0);
      return `${count} requests one after another took ${time(value)}: each left when the one before was answered`;
    }
    case 'repeated':
      return same
        ? `${value} requests for the same thing within 2 s: GET ${address}`
        : `${value} requests within 2 s that only differ in an id: GET ${addressOf(address)}`;
    case 'memory':
      return `memory grew by ${value} MB while the report was recorded`;
    case 'start':
      return `${time(value)} from the icon to the first picture`;
  }
}

/** How many other times, screens or requests are listed one by one. */
const OTHER_TIMES = 5;

/** The first of `all`, one by one, and how many more there are. */
function listed(all: readonly string[]): string {
  const more = all.length - OTHER_TIMES;
  return `${all.slice(0, OTHER_TIMES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** One finding: what, then what was going on. */
function findingText(finding: Finding): string {
  const { kind, level, tMs, route, part, before, request, moments } = finding;
  const { elsewhere = [], requests = [], shares = [], lostMs = 0 } = finding;
  // The app may have opened long before what the report holds.
  const place = kind === 'start' ? 'app start' : `${at(tMs)}${route ? ` ${route}` : ''}`;
  const lines = [`[${level}] ${place}: ${oneLine(what(finding))}`];
  const others = moments.filter((moment) => moment.tMs !== tMs);
  if (others.length) {
    const each = others.map((one) => `${at(one.tMs)} (${time(one.ms)})`);
    lines.push(`also at: ${listed(each)} · ${time(sumOf(moments, ({ ms }) => ms))} in all`);
  }
  if (elsewhere.length) {
    const each = elsewhere.map(
      (one) => `${one.route ?? 'an unnamed screen'} (${time(one.lostMs)})`
    );
    const inAll = lostMs + sumOf(elsewhere, (one) => one.lostMs);
    lines.push(`the same on: ${listed(each)} · ${time(inAll)} in all`);
  }
  if (requests.length) {
    const each = requests.flatMap(({ request: { event }, times }) => {
      if (event.kind !== 'http') return [];
      const name = `${event.method} ${clip(addressOf(event.sanitizedUrl), 160)}`;
      return [times > 1 ? `${times} x ${name}` : name];
    });
    lines.push(`in order: ${oneLine(listed(each))}`);
  }
  if (shares.length) {
    const each = shares.map((share) => `${share.percent}% while ${PART_TEXT[share.part]}`);
    lines.push(`lost: ${each.join(' · ')}`);
  } else if (part) lines.push(`meanwhile: ${PART_TEXT[part]}`);
  if (kind === 'screen' && request) lines.push(`in flight meanwhile: ${oneLine(rowText(request))}`);
  if (kind === 'freeze' && request) lines.push(`just answered: ${oneLine(rowText(request))}`);
  if (kind !== 'tap' && before) lines.push(`just before: ${oneLine(rowText(before))}`);
  return lines.join('\n   ');
}

const cell = (name: string, measure: Graded, unit: (value: number) => string): string[] =>
  measure
    ? [`${name} ${unit(measure.value)}${measure.level === 'good' ? '' : ` [${measure.level}]`}`]
    : [];

const lost = (name: string, measure: Stutter): string[] =>
  cell(name, measure, (value) => `${time(measure?.lostMs ?? 0)} (${value} per second)`);

function screenLines(performance: ReportPerformance): string[] {
  return screenSummaries(performance).map((screen) => {
    const cells = [
      ...cell('first picture', screen.open, time),
      ...cell('ready', screen.ready, time),
      ...lost('scroll lost', screen.scroll),
      ...lost('all movement lost', screen.movement),
      ...cell('slowest tap', screen.tap, time),
      ...cell(
        screen.freezes > 1 ? `froze ${screen.freezes} times, up to` : 'froze',
        screen.freeze,
        time
      ),
      ...(screen.memoryMb === null ? [] : [`${screen.memoryMb} MB`]),
    ];
    return `${screen.route ?? '(unnamed screen)'}: ${cells.join(' · ')}`;
  });
}

/** What the build, the screen and the phone were like. */
function phoneText(performance: ReportPerformance): string {
  const { build, phoneClass, hz, startMs, phone, own } = performance;
  const cpu = phone.flatMap((sample) => sample.cpu ?? []);
  const memory = phone.flatMap((sample) => sample.memoryMb ?? []);
  const facts = [
    build && `${build} build`,
    phoneClass && PHONE_TEXT[phoneClass],
    hz && `${hz} Hz screen`,
    startMs !== null && `app start ${time(startMs)}`,
    cpu.length > 0 && `CPU up to ${Math.max(...cpu)}% of one core`,
    memory.length > 0 && `memory ${Math.min(...memory)}-${Math.max(...memory)} MB`,
    own && `the SDK itself lost ${time(own.lostMs)}, not counted here`,
  ].filter(Boolean);
  return facts.join(' · ');
}

const numbered = (found: readonly Finding[]) =>
  found.map((finding, i) => `${i + 1}. ${findingText(finding)}`);

const isEarly = ({ tMs }: { tMs: number }) => tMs < 0;

/**
 * What a prompt or an issue says: the worst `most`, and what to know to read them. Null when
 * there is nothing to say. Next to a failure only what was really bad adds something.
 */
export function performanceBrief(
  performance: ReportPerformance | null,
  rows: readonly Row[],
  most: number
): { notes: string[]; lines: string[] } | null {
  const found = findings(performance, rows);
  const failed = rows.some((row) => row.fail);
  const worth = failed ? found.filter(({ level }) => level === 'poor') : found;
  if (!worth.length) return null;
  const told = worth.slice(0, most);
  const lines = numbered(told);
  if (worth.length > most) lines.push(`(${worth.length - most} more in the full report)`);
  const early = told.some((one) => isEarly(one) || one.moments.some(isEarly));
  const circumstances = performance ? conditions(performance) : [];
  return {
    notes: [
      `Measured on the phone: what happened and what came before it, not its cause. ${LIMITS_TEXT}`,
      ...(early ? [EARLY_TEXT] : []),
      ...circumstances.map((name) => CONDITION_TEXT[name]),
    ],
    lines,
  };
}

/** Everything that was measured, for `get_performance`; the notes are ours, the rest is data. */
export function performanceReport(
  performance: ReportPerformance | null,
  rows: readonly Row[]
): { notes: string[]; data: string } {
  const found = findings(performance, rows);
  const notes = [LIMITS_TEXT];
  if (!performance) {
    notes.push('The SDK of this report does not measure the app: only its requests can be judged.');
  } else {
    if ([...performance.screens, ...performance.stalls].some(isEarly)) notes.push(EARLY_TEXT);
    notes.push(...conditions(performance).map((name) => CONDITION_TEXT[name]));
  }
  const data = [
    ...(performance ? [phoneText(performance), ''] : []),
    ...(found.length ? numbered(found) : ['Nothing slow was found.']),
    ...(performance?.screens.length
      ? ['', 'Screens:', ...screenLines(performance).map((line) => `  ${line}`)]
      : []),
  ];
  return { notes, data: data.join('\n') };
}

/**
 * The freezes, as lines of the timeline: `t=6.766s froze for 283 ms (build, while scrolling)`. In a
 * debug build almost everything takes long, so each line says it is one.
 */
export function freezeLines({ build, stalls }: ReportPerformance): { tMs: number; line: string }[] {
  const measured = build === 'debug' ? '(measured in a slow debug build)' : '(measured)';
  return stalls.map(({ tMs, ms, part, scroll }) => ({
    tMs,
    line: `${measured} ${at(tMs)} the app froze for ${time(ms)} (${part}${scroll ? ', while scrolling' : ''})`,
  }));
}

/**
 * What held the replay back, as lines of the timeline. A gap in the pictures because the phone
 * was short of memory is not the app standing still, and the reader has to know it.
 */
export function holdLines(
  replay: Pick<ReplayMeta, 'pace'> | null | undefined
): { tMs: number; line: string }[] {
  return (replay?.pace ?? []).map(({ tMs, ms, why, paused, scale, everyMs, tookMs }) => {
    const less = [
      scale !== null && scale < 1 && `pictures at ${Math.round(scale * 100)}% of their size`,
      everyMs !== null && `one every ${time(everyMs)} and at each touch`,
    ].filter(Boolean);
    const how = paused
      ? 'the replay recorded nothing, which is not the app freezing'
      : `the replay recorded less (${less.join(', ')})`;
    const reason = tookMs ? `each picture took this phone ${time(tookMs)}` : HOLD_TEXT[why];
    return { tMs, line: `(measured) ${at(tMs)} for ${time(ms)} ${how}: ${reason}` };
  });
}
