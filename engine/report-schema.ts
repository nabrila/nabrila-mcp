/**
 * `ReportManifestV1` (architecture.md, section 3.4): the JSON inside a report, once decrypted.
 * The content comes from someone else's phone, so every field is checked, every text is capped
 * and anything unknown is dropped. The viewer only ever paints the result as plain text.
 */

import { MAX_IMAGE_SIDE } from './envelope';
import { readMotion, type ReplayMotion } from './replay-motion';
import { readPace, type ReplayHold } from './replay-pace';
import { readPerformance, type ReportPerformance } from './report-performance';
import { clip, oneLine, visibleText } from './safe-text';

const SWIPE_WAYS = ['up', 'down', 'left', 'right'] as const;
/** The way a finger went. */
export type SwipeWay = (typeof SWIPE_WAYS)[number];

export type TapEvent = {
  kind: 'tap';
  tMs: number;
  /** Null for a tap inside `NabrilaMask`: the SDK keeps no position there (CL-05). */
  xNorm: number | null;
  yNorm: number | null;
  targetHint: string | null;
  /** Set when the finger dragged instead of tapping. The position is where it landed. */
  swipe?: SwipeWay;
};
/** A tap with its position, the only kind that can be drawn over the screenshot. */
export type PlacedTap = TapEvent & { xNorm: number; yNorm: number };

export const isPlacedTap = (tap: TapEvent): tap is PlacedTap =>
  tap.xNorm !== null && tap.yNorm !== null;
export type NavigationEvent = {
  kind: 'navigation';
  tMs: number;
  action: string;
  fromRoute: string | null;
  toRoute: string;
  /** The phone's own back button or gesture did it: no touch of the app led there. */
  system?: true;
};
/** Going back, by the app's own arrow or by the phone's button. */
export const wentBack = (event: NavigationEvent): boolean =>
  event.action === 'pop' || event.system === true;
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogEvent = {
  kind: 'log';
  tMs: number;
  level: LogLevel;
  message: string;
  stackTrace: string | null;
};
export type HttpEvent = {
  kind: 'http';
  tMs: number;
  method: string;
  sanitizedUrl: string;
  statusCode: number | null;
  durationMs: number;
  /** It was on its way still when the report was opened: `tMs` is that moment. */
  pending?: true;
  reqBytes: number | null;
  resBytes: number | null;
  reqHeaders: [string, string][];
  resHeaders: [string, string][];
  reqBodyPreview: string | null;
  resBodyPreview: string | null;
};
export type ReportEvent = TapEvent | NavigationEvent | LogEvent | HttpEvent;

/** What the tester says the report is about; null when they did not choose. */
export type ReportKind = 'bug' | 'visual' | 'data' | 'suggestion';
export const REPORT_KINDS: readonly ReportKind[] = ['bug', 'visual', 'data', 'suggestion'];

/** The element the tester pointed at on the screenshot ("this one is wrong"). */
export type PointedElement = {
  xNorm: number;
  yNorm: number;
  /** Widget type, e.g. `ElevatedButton`; can be minified in release builds. */
  widget: string | null;
  /** Visible text or semantics label of the element, already masked by the SDK. */
  label: string | null;
  /** Where the widget is created in the app's code; only in debug and profile builds. */
  source: { file: string; line: number; column: number | null } | null;
};

/** One kept frame of a replay made of single pictures. */
export type ReplayImageFrame = {
  tMs: number;
  bytes: number;
  format: 'jpeg' | 'png';
  width: number;
  height: number;
  /** When what the picture shows appeared, if the phone knows it. */
  cMs?: number;
};

/** Spread of a measure over the frames: median, 90th percentile and worst. */
export type ReplaySpread = { p50: number; p90: number; max: number };

/**
 * What recording the replay cost the phone that sent the report, over its last frames
 * (SDK 0.3.5 and later). `uiMicros` is the time the screen was held per frame, the part that
 * can make the app stutter; `readyMicros` runs until the frame is stored.
 */
export type ReplayCost = {
  frames: number;
  uiMicros: ReplaySpread | null;
  readyMicros: ReplaySpread | null;
  frameBytes: ReplaySpread | null;
  failures: number;
};

/**
 * The moments before the report, stored after the screenshot in the payload. `tMs` shares the
 * origin of the events, so a frame and an event at the same `tMs` happened together. In an MP4,
 * `vMs` is where that moment sits in the video (idle pauses are shortened there).
 */
export type ReplayMeta = ReplayExtras &
  (
    | {
        format: 'mp4';
        bytes: number;
        width: number;
        height: number;
        /** `cMs`: when what the picture shows appeared, if the phone knows it. */
        frames: { tMs: number; vMs: number; cMs?: number }[];
      }
    | { format: 'images'; frames: ReplayImageFrame[] }
  );

/** What a replay may carry besides its pictures. */
type ReplayExtras = {
  cost?: ReplayCost;
  motion?: ReplayMotion;
  /** When something held the recording back on the phone; absent when nothing did. */
  pace?: ReplayHold[];
};

export const REPORT_FRAMEWORKS = ['flutter', 'react-native', 'web'] as const;
export type ReportFramework = (typeof REPORT_FRAMEWORKS)[number];

/** Name and version to show for the app's framework; the one place that decides it. */
export function frameworkLabel(app: {
  framework: ReportFramework;
  frameworkVersion: string | null;
  flutterVersion: string | null;
}): { name: 'Flutter' | 'React Native' | 'Web'; version: string | null } {
  // On the web the version is the browser that sent the report (`Chrome 143.0.7499.40`).
  if (app.framework === 'web') return { name: 'Web', version: app.frameworkVersion };
  return app.framework === 'react-native'
    ? { name: 'React Native', version: app.frameworkVersion }
    : { name: 'Flutter', version: app.frameworkVersion ?? app.flutterVersion };
}

export type ReportManifest = {
  capturedAt: string;
  note: string | null;
  kind: ReportKind | null;
  element: PointedElement | null;
  /** Key and value pairs the app's developers attach (test user, environment, flags). */
  context: [string, string][];
  /** Length of the screenshot in the payload; null in reports made before the replay. */
  screenshotBytes: number | null;
  replay: ReplayMeta | null;
  /** How the app ran on that phone; null when its SDK does not measure it. */
  performance: ReportPerformance | null;
  app: {
    appName: string;
    appVersion: string;
    buildNumber: string;
    flutterVersion: string | null;
    /** The app's framework; reports made before React Native carry none and mean Flutter. */
    framework: ReportFramework;
    /** Version of the framework when it is not Flutter (React Native: `0.88.1`). */
    frameworkVersion: string | null;
    sdkVersion: string;
    activeRoute: string | null;
    /** The git commit the build came from (`--dart-define=NABRILA_COMMIT`), lowercase hex. */
    commit: string | null;
  };
  device: {
    platform: string;
    osVersion: string;
    logicalWidth: number;
    logicalHeight: number;
    pixelRatio: number;
    textScaleFactor: number;
    locale: string | null;
  };
  events: ReportEvent[];
};

const MAX_EVENTS = 150;
const MAX_CONTEXT = 30;
const MAX_REPLAY_FRAMES = 240;
const MAX_REPLAY_BYTES = 2_097_152;
const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/**
 * A text field, cleaned and capped. Flat fields (names, versions, routes, URLs, headers) never
 * hold a line break: they end up on one line of a prompt, an issue or a shell command, where a
 * break could start a heading, an instruction or a new command (AUD-09, AUD-11).
 */
const text = (v: unknown, max: number, flat = false): string | null => {
  if (typeof v !== 'string') return null;
  const clean = visibleText(v);
  return clip(flat ? oneLine(clean) : clean, max);
};
const single = (v: unknown, max: number): string | null => text(v, max, true);

/** A git commit id: 7 to 40 hex characters. Anything else is dropped, never shown. */
const COMMIT_RX = /^[0-9a-f]{7,40}$/;
const commitOf = (v: unknown): string | null =>
  typeof v === 'string' && COMMIT_RX.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null;

/** An HTTP method as curl and the agent see it: letters only, so it cannot carry anything else. */
const METHOD = /^[A-Z]{1,16}$/;
/** A header name is an RFC 9110 token: no `:`, no space, no `@` (curl reads `-H @file`). */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function headers(v: unknown): [string, string][] {
  if (!isObj(v)) return [];
  const out: [string, string][] = [];
  for (const [name, value] of Object.entries(v).slice(0, 50)) {
    const shown = single(value, 1000);
    const label = single(name, 100);
    if (shown !== null && label && HEADER_NAME.test(label)) out.push([label, shown]);
  }
  return out;
}

/**
 * Layout widgets an SDK names when a tap lands on no control (`Scrollable`, `Scaffold`):
 * they tell a reader nothing, so such a tap reads as a touch on the screen.
 */
const LAYOUT_TARGETS = new Set([
  'Align',
  'AnimatedBuilder',
  'AnimatedDefaultTextStyle',
  'Builder',
  'Center',
  'Column',
  'Container',
  'CupertinoPageScaffold',
  'CustomScrollView',
  'DecoratedBox',
  'Expanded',
  'Flexible',
  'GlowingOverscrollIndicator',
  'GridView',
  'LayoutBuilder',
  'ListenableBuilder',
  'ListView',
  'Material',
  'MaterialApp',
  'Navigator',
  'NestedScrollView',
  'NotificationListener',
  'Overlay',
  'Padding',
  'PageView',
  'RawScrollbar',
  'RepaintBoundary',
  'Row',
  'SafeArea',
  'Scaffold',
  'Scrollable',
  'Scrollbar',
  'SingleChildScrollView',
  'SizedBox',
  'Stack',
  'StretchEffect',
  'StretchingOverscrollIndicator',
  'Viewport',
]);

const tapTarget = (v: unknown): string | null => {
  const hint = single(v, 80);
  return hint !== null && LAYOUT_TARGETS.has(hint) ? null : hint;
};

function event(v: unknown): ReportEvent | null {
  if (!isObj(v)) return null;
  const tMs = num(v.tMs);
  if (tMs === null || tMs < 0) return null;
  switch (v.kind) {
    case 'tap': {
      const targetHint = tapTarget(v.targetHint);
      // Inside a mask the SDK sends both coordinates as null: kept, with no position.
      if (v.xNorm === null && v.yNorm === null) {
        return { kind: 'tap', tMs, xNorm: null, yNorm: null, targetHint };
      }
      const x = num(v.xNorm);
      const y = num(v.yNorm);
      if (x === null || y === null) return null;
      const swipe = SWIPE_WAYS.find((way) => way === v.swipe);
      const spot = { xNorm: clamp01(x), yNorm: clamp01(y) };
      return { kind: 'tap', tMs, ...spot, targetHint, ...(swipe && { swipe }) };
    }
    case 'navigation': {
      const toRoute = single(v.toRoute, 300);
      if (toRoute === null) return null;
      const action = single(v.action, 40) ?? 'push';
      const fromRoute = single(v.fromRoute, 300);
      const system = v.system === true && { system: true as const };
      return { kind: 'navigation', tMs, action, fromRoute, toRoute, ...system };
    }
    case 'log': {
      const message = text(v.message, 4000);
      if (message === null) return null;
      const level = LOG_LEVELS.find((l) => l === v.level) ?? 'info';
      return { kind: 'log', tMs, level, message, stackTrace: text(v.stackTrace, 16_000) };
    }
    case 'http': {
      const method = single(v.method, 16)?.toUpperCase() ?? null;
      const sanitizedUrl = single(v.sanitizedUrl, 2000);
      if (method === null || !METHOD.test(method) || sanitizedUrl === null) return null;
      const status = num(v.statusCode);
      return {
        kind: 'http',
        tMs,
        method,
        sanitizedUrl,
        statusCode: status !== null && status >= 100 && status <= 599 ? Math.trunc(status) : null,
        durationMs: Math.max(0, num(v.durationMs) ?? 0),
        ...(v.pending === true && { pending: true as const }),
        reqBytes: num(v.reqBytes),
        resBytes: num(v.resBytes),
        reqHeaders: headers(v.reqHeaders),
        resHeaders: headers(v.resHeaders),
        reqBodyPreview: text(v.reqBodyPreview, 8000),
        resBodyPreview: text(v.resBodyPreview, 8000),
      };
    }
    default:
      return null;
  }
}

function element(v: unknown): PointedElement | null {
  if (!isObj(v)) return null;
  const x = num(v.xNorm);
  const y = num(v.yNorm);
  if (x === null || y === null) return null;
  let source: PointedElement['source'] = null;
  if (isObj(v.source)) {
    const file = single(v.source.file, 300);
    const line = num(v.source.line);
    if (file && line !== null && line >= 1) {
      const column = num(v.source.column);
      source = {
        file,
        line: Math.trunc(line),
        column: column !== null && column >= 1 ? Math.trunc(column) : null,
      };
    }
  }
  return {
    xNorm: clamp01(x),
    yNorm: clamp01(y),
    widget: single(v.widget, 120),
    label: single(v.label, 200),
    source,
  };
}

function context(v: unknown): [string, string][] {
  if (!isObj(v)) return [];
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(v).slice(0, MAX_CONTEXT)) {
    const label = single(key, 60);
    const shown =
      typeof value === 'number' || typeof value === 'boolean' ? String(value) : text(value, 500);
    if (label && shown !== null) out.push([label, shown]);
  }
  return out;
}

const size = (v: unknown, max: number): number | null => {
  const n = num(v);
  return n !== null && n >= 0 && n <= max && Number.isInteger(n) ? n : null;
};

/** An hour, in microseconds: far above any real frame. */
const MAX_COST_MICROS = 3_600_000_000;

function spread(v: unknown, max: number): ReplaySpread | null {
  if (!isObj(v)) return null;
  const p50 = size(v.p50, max);
  const p90 = size(v.p90, max);
  const top = size(v.max, max);
  return p50 !== null && p90 !== null && top !== null ? { p50, p90, max: top } : null;
}

/** Undefined when absent or unreadable: the replay itself still plays. */
function cost(v: unknown): ReplayCost | undefined {
  if (!isObj(v)) return undefined;
  const frames = size(v.frames, 1_000_000);
  if (frames === null) return undefined;
  return {
    frames,
    uiMicros: spread(v.syncMicros, MAX_COST_MICROS),
    readyMicros: spread(v.totalMicros, MAX_COST_MICROS),
    frameBytes: spread(v.bytes, MAX_REPLAY_BYTES),
    failures: size(v.failures, 1_000_000) ?? 0,
  };
}

const changed = (cMs: unknown): { cMs?: number } => {
  const at = num(cMs);
  return at === null ? {} : { cMs: Math.max(0, at) };
};

/** Each one is left out when it cannot be read. */
function extras(v: Obj): ReplayExtras {
  const spent = cost(v.cost);
  const motion = readMotion(v.motion);
  const pace = readPace(v.pace);
  return {
    ...(spent && { cost: spent }),
    ...(motion && { motion }),
    ...(pace.length > 0 && { pace }),
  };
}

function replay(v: unknown): ReplayMeta | null {
  if (!isObj(v) || !Array.isArray(v.frames)) return null;
  const raw = v.frames.slice(0, MAX_REPLAY_FRAMES).filter(isObj);
  if (v.format === 'mp4') {
    const bytes = size(v.bytes, MAX_REPLAY_BYTES);
    const width = size(v.width, MAX_IMAGE_SIDE);
    const height = size(v.height, MAX_IMAGE_SIDE);
    if (!bytes || !width || !height) return null;
    const frames = raw.flatMap((f) => {
      const [tMs, vMs] = [num(f.tMs), num(f.vMs)];
      if (tMs === null || vMs === null || vMs < 0) return [];
      return [{ tMs: Math.max(0, tMs), vMs, ...changed(f.cMs) }];
    });
    if (!frames.length) return null;
    return { format: 'mp4', bytes, width, height, frames, ...extras(v) };
  }
  if (v.format === 'images') {
    const frames: ReplayImageFrame[] = [];
    for (const f of raw) {
      const tMs = num(f.tMs);
      const bytes = size(f.bytes, MAX_REPLAY_BYTES);
      const width = size(f.width, MAX_IMAGE_SIDE);
      const height = size(f.height, MAX_IMAGE_SIDE);
      const format = f.format === 'jpeg' || f.format === 'png' ? f.format : null;
      // A frame with a bad length would shift every frame after it: the replay is dropped.
      // Older Flutter SDKs could emit negative tMs before the first event; clamp to 0 to salvage them.
      if (tMs === null || !bytes || !width || !height || !format) return null;
      frames.push({ tMs: Math.max(0, tMs), bytes, format, width, height, ...changed(f.cMs) });
    }
    if (!frames.length) return null;
    return { format: 'images', frames, ...extras(v) };
  }
  return null;
}

/** Null when the JSON is not a version 1 manifest with its required fields. */
export function parseManifest(value: unknown): ReportManifest | null {
  if (!isObj(value) || value.schemaVersion !== 1) return null;
  const capturedAt = single(value.capturedAt, 40);
  const { app, device } = value;
  if (capturedAt === null || Number.isNaN(Date.parse(capturedAt))) return null;
  if (!isObj(app) || !isObj(device)) return null;
  const appName = single(app.appName, 100);
  const platform = single(device.platform, 40);
  if (appName === null || platform === null) return null;
  const note = text(typeof value.note === 'string' ? value.note.trim() : null, 1000);
  const events = (Array.isArray(value.events) ? value.events : [])
    .slice(-MAX_EVENTS)
    .map(event)
    .filter((e): e is ReportEvent => e !== null)
    .sort((a, b) => a.tMs - b.tMs);
  return {
    capturedAt,
    note: note ? note : null,
    kind: REPORT_KINDS.find((k) => k === value.kind) ?? null,
    element: element(value.element),
    context: context(value.context),
    screenshotBytes: size(value.screenshotBytes, MAX_REPLAY_BYTES),
    replay: replay(value.replay),
    performance: readPerformance(value.performance),
    app: {
      appName,
      appVersion: single(app.appVersion, 40) ?? '',
      buildNumber: single(app.buildNumber, 40) ?? '',
      flutterVersion: single(app.flutterVersion, 40),
      framework: REPORT_FRAMEWORKS.find((f) => f === app.framework) ?? 'flutter',
      frameworkVersion: single(app.frameworkVersion, 40),
      sdkVersion: single(app.sdkVersion, 40) ?? '',
      activeRoute: single(app.activeRoute, 300),
      commit: commitOf(app.commit),
    },
    device: {
      platform,
      osVersion: single(device.osVersion, 80) ?? '',
      logicalWidth: num(device.logicalWidth) ?? 0,
      logicalHeight: num(device.logicalHeight) ?? 0,
      pixelRatio: num(device.pixelRatio) ?? 1,
      textScaleFactor: num(device.textScaleFactor) ?? 1,
      locale: single(device.locale, 20),
    },
    events,
  };
}
