/**
 * How the app ran on the phone that sent the report, as the SDK measured it (architecture.md,
 * section 3.19). It comes from someone else's phone: every number is checked, every list is
 * capped and anything unknown is dropped. Pure: no DOM, no Svelte.
 */
import { clip, oneLine, visibleText } from './safe-text';

/**
 * Movement and what of it was lost to late pictures, in ms. `lostIn` splits that by what took the
 * longest in each of them; empty when the report does not say.
 */
export type Fluency = {
  movingMs: number;
  lostMs: number;
  lostIn: Partial<Record<StallPart, number>>;
  worstMs: number;
};

/** One time the person was on a screen. */
export type ScreenVisit = {
  route: string | null;
  /** When it began, on the clock of the events; below zero, before the first of them. */
  tMs: number;
  ms: number;
  /** Since the person asked for it: its first picture, and everything on it. */
  openMs: number | null;
  readyMs: number | null;
  frames: number;
  late: number;
  all: Fluency;
  /** The part of it in which a list was moving. */
  scroll: Fluency | null;
  /** The slowest answer to a tap on it. */
  tapMs: number | null;
  memoryMb: number | null;
};

/**
 * What took so long, as the engine tells it: the app's code building the screen, the phone drawing
 * it, or the app's thread busy with anything else.
 */
export const STALL_PARTS = ['build', 'raster', 'busy'] as const;
export type StallPart = (typeof STALL_PARTS)[number];

/**
 * A moment the app stopped answering; `scroll`, while a list was moving. `held`: a picture waited
 * for it, so what it took is also in the movement of its screen.
 */
export type Stall = { tMs: number; ms: number; part: StallPart; scroll: boolean; held: boolean };

/** Something that took `ms` from `tMs` on. */
export type Moment = { tMs: number; ms: number };

/** How the phone was doing. `cpu`: share of one core, in percent, since the sample before. */
export type PhoneSample = {
  tMs: number;
  cpu: number | null;
  memoryMb: number | null;
  /** 0 nominal, 1 fair, 2 serious, 3 critical. */
  heat: number;
  powerSave: boolean;
  lowMemory: boolean;
};

export const BUILDS = ['debug', 'profile', 'release'] as const;

/** How strong the phone is, by its memory and by what Android says of it. */
export const PHONE_CLASSES = ['low', 'normal', 'high'] as const;
export type PhoneClass = (typeof PHONE_CLASSES)[number];

export type ReportPerformance = {
  build: (typeof BUILDS)[number] | null;
  phoneClass: PhoneClass | null;
  /** Pictures a second the screen of the phone can show. */
  hz: number | null;
  /** From the icon to the first picture. */
  startMs: number | null;
  screens: ScreenVisit[];
  stalls: Stall[];
  /** Every picture that came late, and by how much. */
  late: Moment[];
  /** Every tap the app answered with a picture, and how long it took. */
  taps: Moment[];
  phone: PhoneSample[];
  /** What the SDK itself took from the app; already left out of everything above. */
  own: { ms: number; lostMs: number } | null;
};

/** A day, in ms: nothing in a report lasts longer. */
const DAY = 86_400_000;
const MOST = { screens: 60, stalls: 100, late: 600, taps: 300, phone: 100 };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const whole = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null;
const ms = (v: unknown) => whole(v, 0, DAY);
const at = (v: unknown) => whole(v, -DAY, DAY);

const items = (v: unknown, most: number): Obj[] =>
  Array.isArray(v) ? v.slice(-most).filter(isObj) : [];

function fluency(v: Obj): Fluency {
  const lostIn: Fluency['lostIn'] = {};
  for (const part of STALL_PARTS) {
    const lost = isObj(v.lostIn) ? ms(v.lostIn[part]) : null;
    if (lost) lostIn[part] = lost;
  }
  return {
    movingMs: ms(v.movingMs) ?? 0,
    lostMs: ms(v.lostMs) ?? 0,
    lostIn,
    worstMs: ms(v.worstMs) ?? 0,
  };
}

/** `[t0, ms, Δt, ms, …]` → moments; none when it is not one of those. */
function moments(v: unknown, most: number): Moment[] {
  if (!Array.isArray(v) || v.length % 2 !== 0 || v.length > most * 4) return [];
  const out: Moment[] = [];
  let tMs = 0;
  for (let i = 0; i < v.length; i += 2) {
    const [step, took] = [at(v[i]), ms(v[i + 1])];
    if (step === null || took === null) return [];
    out.push({ tMs: (tMs += step), ms: took });
  }
  return out.slice(-most);
}

/** Null when the report has none, or it cannot be read. */
export function readPerformance(value: unknown): ReportPerformance | null {
  if (!isObj(value)) return null;
  const screens = items(value.screens, MOST.screens).flatMap((v): ScreenVisit[] => {
    const [tMs, took] = [at(v.tMs), ms(v.ms)];
    if (tMs === null || took === null) return [];
    const route = typeof v.route === 'string' ? clip(oneLine(visibleText(v.route)), 300) : null;
    return [
      {
        route: route ? route : null,
        tMs,
        ms: took,
        openMs: ms(v.openMs),
        readyMs: ms(v.readyMs),
        frames: whole(v.frames, 0, DAY) ?? 0,
        late: whole(v.late, 0, DAY) ?? 0,
        all: fluency(v),
        scroll: isObj(v.scroll) ? fluency(v.scroll) : null,
        tapMs: ms(v.tapMs),
        memoryMb: whole(v.memoryMb, 0, 1_000_000),
      },
    ];
  });
  const stalls = items(value.stalls, MOST.stalls).flatMap((v): Stall[] => {
    const [tMs, took] = [at(v.tMs), ms(v.ms)];
    const part = STALL_PARTS.find((name) => name === v.in);
    if (tMs === null || !took || !part) return [];
    return [{ tMs, ms: took, part, scroll: v.scroll === true, held: ms(v.buildMs) !== null }];
  });
  const phone = items(value.phone, MOST.phone).flatMap((v): PhoneSample[] => {
    const tMs = at(v.tMs);
    if (tMs === null) return [];
    return [
      {
        tMs,
        cpu: whole(v.cpu, 0, 10_000),
        memoryMb: whole(v.memoryMb, 0, 1_000_000),
        heat: whole(v.heat, 0, 3) ?? 0,
        powerSave: v.powerSave === true,
        lowMemory: v.lowMemory === true,
      },
    ];
  });
  if (!screens.length && !stalls.length) return null;
  const own = isObj(value.own) ? { ms: ms(value.own.ms), lostMs: ms(value.own.lostMs) } : null;
  return {
    build: BUILDS.find((name) => name === value.build) ?? null,
    phoneClass: PHONE_CLASSES.find((name) => name === value.phoneClass) ?? null,
    hz: whole(value.hz, 1, 1000),
    startMs: ms(value.startMs),
    screens: screens.sort((a, b) => a.tMs - b.tMs),
    stalls: stalls.sort((a, b) => a.tMs - b.tMs),
    late: moments(value.late, MOST.late),
    taps: moments(value.taps, MOST.taps),
    phone: phone.sort((a, b) => a.tMs - b.tMs),
    own: own && own.ms !== null && own.lostMs !== null ? { ms: own.ms, lostMs: own.lostMs } : null,
  };
}
