/**
 * Pure rules behind the panel's frame: the "first steps" checklist and how loud the monthly
 * quota should be. The numbers come from `src/lib/server/panel-summary.ts`.
 */

import { hasMembers, type Plan } from './workspace-rules';

/** What the server counts for one workspace, on every page of the panel. */
export interface PanelCounts {
  plan: Plan;
  /** Reports counted this month, and the plan's monthly quota. */
  used: number;
  quota: number;
  /** Live reports still open or reopened by the tester (D29). */
  unresolved: number;
  /** Active apps. */
  apps: number;
  /** Whether any report ever arrived, live or not: the SDK is wired up. */
  anyReport: boolean;
  /** People in the workspace plus pending invitations (Team only; 1 otherwise). */
  people: number;
}

export type SetupStepId = 'workspace' | 'app' | 'report' | 'invite' | 'agent';

export interface SetupStep {
  id: SetupStepId;
  done: boolean;
  /** Steps the server cannot see (the coding agent runs on the person's machine). */
  manual: boolean;
}

/**
 * Four steps, the first already done: a list that starts at 1 of 4 gets finished more often
 * than one that starts at 0 of 3, and creating the workspace really is a step. Team asks to
 * invite someone; Free and Pro, which are one person, ask to connect the coding agent instead.
 */
export function setupSteps(summary: PanelCounts, agentDone: boolean): SetupStep[] {
  const last: SetupStep = hasMembers(summary.plan)
    ? { id: 'invite', done: summary.people > 1, manual: false }
    : { id: 'agent', done: agentDone, manual: true };
  return [
    { id: 'workspace', done: true, manual: false },
    { id: 'app', done: summary.apps > 0, manual: false },
    { id: 'report', done: summary.anyReport, manual: false },
    last,
  ];
}

/** The first step left, which the checklist points at. */
export function nextStep(steps: SetupStep[]): SetupStep | null {
  return steps.find((step) => !step.done) ?? null;
}

export type QuotaLevel = 'calm' | 'near' | 'full';

/** The quota only asks for attention from 80 %: below that it is not news. */
export function quotaLevel(used: number, quota: number): QuotaLevel {
  if (quota <= 0 || used >= quota) return 'full';
  return used / quota >= 0.8 ? 'near' : 'calm';
}

/** The month resets on the 1st, in UTC, like `private.monthly_usage` counts it. */
export function quotaResetsOn(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

/** Whole days left until the month resets, counting a part of a day as one (never below 1). */
export function daysUntilReset(now: Date): number {
  const ms = Date.parse(quotaResetsOn(now)) - now.getTime();
  return Math.max(1, Math.ceil(ms / 86_400_000));
}
