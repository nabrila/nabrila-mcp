/**
 * Steps to reproduce, written from what the SDK recorded: the screens the tester opened, what
 * they tapped, the requests that failed and the errors. No AI and nothing guessed: every step
 * points at an event. The viewer words them in its language; the MCP server in English.
 * Pure: no DOM, no Svelte, no messages.
 */
import { routeName } from './replay-guide';
import { wentBack, type ReportManifest, type SwipeWay } from './report-schema';
import { headOf } from './safe-text';
import { correlate, type Row } from './timeline-correlator';

export type ReproStep =
  | { kind: 'start'; route: string | null }
  /** `system`: with the phone's own back button or gesture. */
  | { kind: 'open'; route: string; back: boolean; system?: true }
  /** `masked`: inside `NabrilaMask`, where the SDK keeps neither the label nor the position. */
  | { kind: 'tap'; target: string | null; times: number; masked?: true }
  | { kind: 'swipe'; way: SwipeWay; target: string | null; times: number }
  | { kind: 'request'; method: string; url: string; status: number | null }
  | { kind: 'error'; message: string }
  | { kind: 'report'; route: string | null };

/** Steps beyond this are cut from the start: the last moments matter most. */
export const MAX_STEPS = 25;

/** Path of a sanitized URL, without host or query, for a short step. */
export function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname || '/';
  } catch {
    return url.split('?')[0];
  }
}

const firstLine = (text: string): string => headOf(text.split('\n')[0], 160);

export function buildReproSteps(manifest: ReportManifest): ReproStep[] {
  const events = manifest.events;
  const firstNav = events.find((e) => e.kind === 'navigation');
  const steps: ReproStep[] = [
    {
      kind: 'start',
      route: firstNav?.kind === 'navigation' ? (firstNav.fromRoute ?? null) : null,
    },
  ];
  const seenErrors = new Set<string>();
  for (const row of correlate(events).rows) {
    const step = stepOf(row, seenErrors);
    if (!step) continue;
    const last = steps[steps.length - 1];
    // The same tap again and again is one step: "tapped Pay (3 times)".
    if (
      step.kind === 'tap' &&
      last.kind === 'tap' &&
      last.target === step.target &&
      last.masked === step.masked
    ) {
      last.times += 1;
      continue;
    }
    // So is a list gone through swipe by swipe, wherever the finger landed each time.
    if (step.kind === 'swipe' && last.kind === 'swipe' && last.way === step.way) {
      last.times += 1;
      if (last.target !== step.target) last.target = null;
      continue;
    }
    steps.push(step);
  }
  steps.push({ kind: 'report', route: manifest.app.activeRoute });
  if (steps.length <= MAX_STEPS) return steps;
  return [steps[0], ...steps.slice(steps.length - (MAX_STEPS - 1))];
}

function stepOf({ event, fail }: Row, seenErrors: Set<string>): ReproStep | null {
  switch (event.kind) {
    case 'navigation':
      return {
        kind: 'open',
        route: routeName(event.toRoute),
        back: wentBack(event),
        ...(event.system && { system: true }),
      };
    case 'tap':
      if (event.swipe) {
        return { kind: 'swipe', way: event.swipe, target: event.targetHint, times: 1 };
      }
      return event.xNorm === null && event.targetHint === null
        ? { kind: 'tap', target: null, times: 1, masked: true }
        : { kind: 'tap', target: event.targetHint, times: 1 };
    case 'http':
      return fail
        ? {
            kind: 'request',
            method: event.method,
            url: shortUrl(event.sanitizedUrl),
            status: event.statusCode,
          }
        : null;
    case 'log': {
      if (!fail) return null;
      const message = firstLine(event.message);
      // The same error repeated in a loop says nothing new.
      if (seenErrors.has(message)) return null;
      seenErrors.add(message);
      return { kind: 'error', message };
    }
  }
}

/** English wording, for the MCP server, the agent prompt and Markdown exports. */
export function reproStepText(step: ReproStep): string {
  switch (step.kind) {
    case 'start':
      return step.route ? `Open the app on ${routeName(step.route)}` : 'Open the app';
    case 'open':
      if (!step.back) return `Go to ${step.route}`;
      return `Go back to ${step.route}${step.system ? " with the phone's back button or gesture" : ''}`;
    case 'tap': {
      const what = step.target
        ? `Tap "${step.target}"`
        : step.masked
          ? 'Tap a protected area'
          : 'Tap the screen';
      return step.times > 1 ? `${what} (${step.times} times)` : what;
    }
    case 'swipe': {
      const what = `Swipe ${step.way}${step.target ? ` on "${step.target}"` : ''}`;
      return step.times > 1 ? `${what} (${step.times} times)` : what;
    }
    case 'request':
      return `${step.method} ${step.url} fails${step.status === null ? ' (no answer)' : ` with ${step.status}`}`;
    case 'error':
      return `Error: ${step.message}`;
    case 'report':
      return step.route ? `Report sent from ${routeName(step.route)}` : 'Report sent';
  }
}
