/**
 * How good each measure of an app is: the same limits for the light on the phone, the report and
 * the agent that reads it. The SDK has its own copy (`performance_rules.dart`); both are checked
 * against `packages/nabrila/test/fixtures/performance.json`. Pure: no DOM, no Svelte.
 */
export type Level = 'good' | 'fair' | 'poor';

const LEVELS: readonly Level[] = ['good', 'fair', 'poor'];

/** The worst of several; good when there is none. */
export const worstOf = (levels: readonly Level[]): Level =>
  LEVELS[Math.max(0, ...levels.map((level) => LEVELS.indexOf(level)))] ?? 'good';

const milder = (one: Level, other: Level): Level =>
  LEVELS.indexOf(one) < LEVELS.indexOf(other) ? one : other;

type Limit = { good: number; fair: number };

const of = (value: number, { good, fair }: Limit): Level =>
  value <= good ? 'good' : value <= fair ? 'fair' : 'poor';

/** Up to where each measure is good, and up to where it is only fair. */
export const LIMITS = {
  smoothness: { good: 5, fair: 10 },
  answer: { good: 100, fair: 250 },
  wait: { good: 1000, fair: 4000 },
  start: { good: 2000, fair: 5000 },
} as const satisfies Record<string, Limit>;

/**
 * From a tap until the app draws again, and how long the screen stays frozen. Apple: under 100 ms
 * goes unnoticed, from 250 ms on it is a hang.
 * https://developer.apple.com/documentation/xcode/understanding-user-interface-responsiveness
 */
export const answer = (ms: number): Level => of(ms, LIMITS.answer);

/**
 * Movement of `movingMs` that lost `lostMs` in all. Apple counts what is lost in each second:
 * under 5 ms is good, past 10 people are bothered.
 * https://developer.apple.com/videos/play/tech-talks/10855/
 * In a short animation one late picture is already past that and nobody sees it, so a movement is
 * never worse than a single freeze as long as all it lost.
 */
export const smoothness = (lostMs: number, movingMs: number): Level =>
  milder(of((lostMs * 1000) / movingMs, LIMITS.smoothness), answer(lostMs));

/**
 * Until a screen has everything on it, or a request has its answer. One second keeps a person's
 * train of thought (Nielsen); past four Google calls a page poor.
 * https://www.nngroup.com/articles/response-times-3-important-limits/ and https://web.dev/articles/lcp
 */
export const wait = (ms: number): Level => of(ms, LIMITS.wait);

/**
 * From the icon to the first picture. Google Play: five seconds from cold is excessive, and two
 * when the app was still warm. https://developer.android.com/topic/performance/vitals/launch-time
 */
export const start = (ms: number): Level => of(ms, LIMITS.start);

/** A screen that stays still this long, in ms, is frozen and not only slow. */
export const STALL_MS = 100;

/** Movement shorter than this, in ms, says nothing about smoothness: one late picture decides it. */
export const LEAST_MOVING_MS = 500;
