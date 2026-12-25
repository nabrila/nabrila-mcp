/**
 * A Maestro flow written from what the SDK recorded, to take a clean copy of the app back to the
 * screen of the report. Nothing is guessed: what the report does not know (typed text, a PIN) is
 * a `TODO` line, never an invented step. Pure: no DOM, no Svelte, no messages.
 *
 * Every text comes from someone else's phone. Maestro runs `${…}` as JavaScript and reads a text
 * as a regular expression, so each one is escaped as a pattern and quoted as JSON, which is YAML.
 */
import type { NavigationEvent, ReportManifest, TapEvent } from './report-schema';

export type MaestroFlow = {
  yaml: string;
  /** What the person has to know or fill in, in English and with no text from the report. */
  notes: string[];
};

type Step = NavigationEvent | TapEvent;

/** The longest label the SDK keeps: one this long may have lost its end. */
const LONGEST_LABEL = 80;
const HIDDEN = '[REDACTED]';
/** Between two taps on the same thing. Maestro's own is 100 ms. */
const MIN_DELAY = 100;
const MAX_DELAY = 2000;
/** How far a finger went is not in the report; this goes through less than a screen. */
const SWIPE_LENGTH = 40;

const escapePattern = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** Matches the whole label, or one line of it: Flutter joins the texts of a row in one label. */
function pattern(label: string): string {
  const cut = label.endsWith('…') || label.length >= LONGEST_LABEL;
  const known = label.replace(/…$/, '').split(HIDDEN).map(escapePattern).join('.*');
  return `(.*\\n)?${known}${cut ? '.*' : ''}(\\n.*)?`;
}

const percent = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 100);
const point = (x: number, y: number): string => JSON.stringify(`${x}%,${y}%`);
/** Only what is left once the hidden parts are out says which element it was. */
const named = (tap: TapEvent): tap is TapEvent & { targetHint: string } =>
  tap.targetHint !== null && tap.targetHint.replaceAll(HIDDEN, '').replace('…', '').trim() !== '';

const near = (a: number | null, b: number | null) => Math.abs((a ?? 0) - (b ?? 0)) < 0.03;

/** `next` does the same again: one step, repeated. */
function same(tap: TapEvent, next: Step | undefined): next is TapEvent {
  if (next?.kind !== 'tap' || next.swipe !== tap.swipe) return false;
  // A list gone through swipe by swipe, wherever the finger landed each time.
  if (tap.swipe) return true;
  if (next.targetHint !== tap.targetHint || (tap.xNorm === null) !== (next.xNorm === null)) {
    return false;
  }
  // With no name, the place is all there is to tell two buttons apart.
  return named(tap) || (near(tap.xNorm, next.xNorm) && near(tap.yNorm, next.yNorm));
}

export function buildMaestroFlow(manifest: ReportManifest): MaestroFlow {
  const steps = manifest.events.filter(
    (e): e is Step => e.kind === 'tap' || e.kind === 'navigation'
  );
  const lines: string[] = [];
  const add = (name: string, args: Record<string, string>) => {
    lines.push(`- ${name}:`, ...Object.entries(args).map(([key, value]) => `    ${key}: ${value}`));
  };
  let masked = 0;
  let byPlace = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (step.kind === 'navigation') {
      if (step.system) lines.push('- back');
      if (lines.length && lines.at(-1) !== '- waitForAnimationToEnd') {
        lines.push('- waitForAnimationToEnd');
      }
      continue;
    }
    let last = step;
    let times = 1;
    while (same(step, steps[i + 1])) {
      last = steps[++i] as TapEvent;
      times++;
    }
    if (step.swipe) {
      const next = steps[i + 1];
      // The list is gone through until what was tapped next shows up, on a phone of any size.
      if (
        (step.swipe === 'up' || step.swipe === 'down') &&
        next?.kind === 'tap' &&
        named(next) &&
        !next.swipe
      ) {
        add('scrollUntilVisible', {
          element: JSON.stringify(pattern(next.targetHint)),
          direction: step.swipe === 'up' ? 'DOWN' : 'UP',
        });
        continue;
      }
      for (let n = 0; n < times; n++) add('swipe', swipeArgs(step));
      continue;
    }
    const repeat: Record<string, string> =
      times === 1
        ? {}
        : {
            repeat: String(times),
            delay: String(
              Math.round(
                Math.min(MAX_DELAY, Math.max(MIN_DELAY, (last.tMs - step.tMs) / (times - 1)))
              )
            ),
          };
    if (named(step)) {
      if (step.xNorm !== null && step.yNorm !== null) {
        lines.push(`# At ${percent(step.xNorm)}%,${percent(step.yNorm)}% of the screen.`);
      }
      add('tapOn', { text: JSON.stringify(pattern(step.targetHint)), ...repeat });
    } else if (step.xNorm === null || step.yNorm === null) {
      masked++;
      lines.push(
        `# TODO: ${times === 1 ? 'one tap' : `${times} taps`} in a protected area (a PIN, a card…). The report does not say where.`
      );
    } else {
      byPlace++;
      add('tapOn', { point: point(percent(step.xNorm), percent(step.yNorm)), ...repeat });
    }
  }
  if (lines.at(-1) !== '- waitForAnimationToEnd') lines.push('- waitForAnimationToEnd');

  const first = steps.find((step) => step.kind === 'navigation');
  const notes = [
    'Text typed with the keyboard is never recorded: where a field was tapped, add an inputText with test data. The screenshot, the replay or the body of a request may show what it was.',
  ];
  if (steps.some((step) => step.kind === 'tap' && named(step))) {
    notes.push(
      'A button with no text or label may carry the name of its component, which is not on the screen. If a text is not found, tap the point written above it: tapOn: { point: "x%,y%" }.'
    );
  }
  if (masked) {
    notes.push(
      'The TODO lines are taps inside NabrilaMask. Ask for test data and write those steps; do not invent a PIN and take the result as the bug.'
    );
  }
  if (byPlace) {
    notes.push(
      `${byPlace === 1 ? 'One step goes' : `${byPlace} steps go`} by position, because the element had no name. It only lands on a screen of about the same shape.`
    );
  }
  if (first?.fromRoute) {
    notes.push(
      'The recording starts with the app already on a screen, not at launch: take the app there first.'
    );
  }
  if (manifest.device.locale) {
    notes.push(
      "Set the phone to the report's locale (see open_report): it changes the texts to tap and how numbers are written."
    );
  }
  if (manifest.events.some((e) => e.kind === 'http' && e.resBodyPreview !== null)) {
    notes.push(
      'The report has answers from the server (get_request). If the bug depends on that data, serve the same answers in the test.'
    );
  }
  return {
    // `launchApp` clears the data: the tester may have been signed in.
    yaml: [
      'appId: ${APP_ID}',
      '---',
      '- launchApp:',
      '    clearState: true',
      '- waitForAnimationToEnd',
      ...lines,
    ].join('\n'),
    notes,
  };
}

function swipeArgs(tap: TapEvent): Record<string, string> {
  const x = percent(tap.xNorm ?? 0.5);
  const y = percent(tap.yNorm ?? 0.5);
  const along = tap.swipe === 'up' || tap.swipe === 'left' ? -SWIPE_LENGTH : SWIPE_LENGTH;
  // Away from the edges, where the phone takes the finger for a gesture of its own.
  const inside = (value: number) => Math.min(95, Math.max(5, value));
  const upright = tap.swipe === 'up' || tap.swipe === 'down';
  return {
    start: point(inside(x), inside(y)),
    end: upright ? point(inside(x), inside(y + along)) : point(inside(x + along), inside(y)),
  };
}
