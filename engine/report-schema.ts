/**
 * `ReportManifestV1` (architecture.md, section 3.4): the JSON inside a report, once decrypted.
 * The content comes from someone else's phone, so every field is checked, every text is capped
 * and anything unknown is dropped. The viewer only ever paints the result as plain text.
 */

import { MAX_IMAGE_SIDE } from './envelope';

export type TapEvent = {
  kind: 'tap';
  tMs: number;
  xNorm: number;
  yNorm: number;
  targetHint: string | null;
};
export type NavigationEvent = {
  kind: 'navigation';
  tMs: number;
  action: string;
  fromRoute: string | null;
  toRoute: string;
};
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
};

/**
 * The moments before the report, stored after the screenshot in the payload. `tMs` shares the
 * origin of the events, so a frame and an event at the same `tMs` happened together. In an MP4,
 * `vMs` is where that moment sits in the video (idle pauses are shortened there).
 */
export type ReplayMeta =
  | {
      format: 'mp4';
      bytes: number;
      width: number;
      height: number;
      frames: { tMs: number; vMs: number }[];
    }
  | { format: 'images'; frames: ReplayImageFrame[] };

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
  app: {
    appName: string;
    appVersion: string;
    buildNumber: string;
    flutterVersion: string | null;
    sdkVersion: string;
    activeRoute: string | null;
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
 * Characters that are invisible or reorder text: controls (except tab and line breaks), bidi
 * overrides, zero-width marks and Unicode tags. They let a report show one thing and hold another
 * ("Trojan Source"), or hide instructions for a coding agent in text that looks harmless.
 * ZWJ and ZWNJ stay: emoji and several scripts need them.
 */
const HIDDEN_CHARS =
  // oxlint-disable-next-line no-control-regex -- matching controls is the point
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f­؜᠎​‎‏‪-‮⁠-⁤⁦-⁯﻿￹-￻]|\udb40[\udc00-\udc7f]/g;

/** Removes the characters above; exported for the tests. */
export const visibleText = (value: string): string => value.replace(HIDDEN_CHARS, '');

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const clean = visibleText(v);
  if (clean.length <= max) return clean;
  // Never leave half of an emoji at the cut.
  const head = clean.slice(0, max);
  return `${/[\ud800-\udbff]$/.test(head) ? head.slice(0, -1) : head}…`;
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function headers(v: unknown): [string, string][] {
  if (!isObj(v)) return [];
  const out: [string, string][] = [];
  for (const [name, value] of Object.entries(v).slice(0, 50)) {
    const shown = text(value, 1000);
    const label = text(name, 100);
    if (shown !== null && label) out.push([label, shown]);
  }
  return out;
}

function event(v: unknown): ReportEvent | null {
  if (!isObj(v)) return null;
  const tMs = num(v.tMs);
  if (tMs === null || tMs < 0) return null;
  switch (v.kind) {
    case 'tap': {
      const x = num(v.xNorm);
      const y = num(v.yNorm);
      if (x === null || y === null) return null;
      const targetHint = text(v.targetHint, 80);
      return { kind: 'tap', tMs, xNorm: clamp01(x), yNorm: clamp01(y), targetHint };
    }
    case 'navigation': {
      const toRoute = text(v.toRoute, 300);
      if (toRoute === null) return null;
      const action = text(v.action, 40) ?? 'push';
      return { kind: 'navigation', tMs, action, fromRoute: text(v.fromRoute, 300), toRoute };
    }
    case 'log': {
      const message = text(v.message, 4000);
      if (message === null) return null;
      const level = LOG_LEVELS.find((l) => l === v.level) ?? 'info';
      return { kind: 'log', tMs, level, message, stackTrace: text(v.stackTrace, 16_000) };
    }
    case 'http': {
      const method = text(v.method, 16);
      const sanitizedUrl = text(v.sanitizedUrl, 2000);
      if (method === null || sanitizedUrl === null) return null;
      const status = num(v.statusCode);
      return {
        kind: 'http',
        tMs,
        method: method.toUpperCase(),
        sanitizedUrl,
        statusCode: status !== null && status >= 100 && status <= 599 ? Math.trunc(status) : null,
        durationMs: Math.max(0, num(v.durationMs) ?? 0),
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
    const file = text(v.source.file, 300);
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
    widget: text(v.widget, 120),
    label: text(v.label, 200),
    source,
  };
}

function context(v: unknown): [string, string][] {
  if (!isObj(v)) return [];
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(v).slice(0, MAX_CONTEXT)) {
    const label = text(key, 60);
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

function replay(v: unknown): ReplayMeta | null {
  if (!isObj(v) || !Array.isArray(v.frames)) return null;
  const raw = v.frames.slice(0, MAX_REPLAY_FRAMES).filter(isObj);
  if (v.format === 'mp4') {
    const bytes = size(v.bytes, MAX_REPLAY_BYTES);
    const width = size(v.width, MAX_IMAGE_SIDE);
    const height = size(v.height, MAX_IMAGE_SIDE);
    if (!bytes || !width || !height) return null;
    const frames = raw
      .map((f) => ({ tMs: num(f.tMs), vMs: num(f.vMs) }))
      .filter((f): f is { tMs: number; vMs: number } => f.tMs !== null && f.vMs !== null)
      .filter((f) => f.tMs >= 0 && f.vMs >= 0);
    return frames.length ? { format: 'mp4', bytes, width, height, frames } : null;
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
      if (tMs === null || tMs < 0 || !bytes || !width || !height || !format) return null;
      frames.push({ tMs, bytes, format, width, height });
    }
    return frames.length ? { format: 'images', frames } : null;
  }
  return null;
}

/** Null when the JSON is not a version 1 manifest with its required fields. */
export function parseManifest(value: unknown): ReportManifest | null {
  if (!isObj(value) || value.schemaVersion !== 1) return null;
  const capturedAt = text(value.capturedAt, 40);
  const { app, device } = value;
  if (capturedAt === null || Number.isNaN(Date.parse(capturedAt))) return null;
  if (!isObj(app) || !isObj(device)) return null;
  const appName = text(app.appName, 100);
  const platform = text(device.platform, 40);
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
    app: {
      appName,
      appVersion: text(app.appVersion, 40) ?? '',
      buildNumber: text(app.buildNumber, 40) ?? '',
      flutterVersion: text(app.flutterVersion, 40),
      sdkVersion: text(app.sdkVersion, 40) ?? '',
      activeRoute: text(app.activeRoute, 300),
    },
    device: {
      platform,
      osVersion: text(device.osVersion, 80) ?? '',
      logicalWidth: num(device.logicalWidth) ?? 0,
      logicalHeight: num(device.logicalHeight) ?? 0,
      pixelRatio: num(device.pixelRatio) ?? 1,
      textScaleFactor: num(device.textScaleFactor) ?? 1,
      locale: text(device.locale, 20),
    },
    events,
  };
}
