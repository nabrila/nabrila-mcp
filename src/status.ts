/**
 * Answers the tester from the coding agent with a status and the fixing version, never free text. The key
 * from the link stays here: it derives the status secret (one-way) and seals the fixing version, so the
 * server only receives a proof and bytes it cannot read.
 */
import { fromBase64url, toBase64url } from '../engine/base64url.ts';
import {
  deriveStatusSecret,
  encodeStatusNote,
  encryptStatusNote,
  isFixedIn,
  type TeamStatus,
} from '../engine/report-status.ts';
import { ReportError } from './errors.ts';
import type { OpenedReport } from './format.ts';
import type { Fetcher } from './open-report.ts';

/** No free text on purpose: only the status and the version that fixes it leave this machine. */
export type StatusInput = { status: TeamStatus; fixedIn?: string };

/** The `error` code of a JSON error body, or null when there is none. */
async function errorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    const code = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : null;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
}

const refused = (message: string) => new ReportError('status_refused', message);

export async function setReportStatus(
  fetcher: Fetcher,
  report: OpenedReport,
  input: StatusInput
): Promise<string> {
  const key = fromBase64url(report.key);
  if (!key || key.length !== 32) throw refused('This report was opened without a usable key.');
  const fixedIn = input.status === 'fixed' ? input.fixedIn?.trim() || null : null;
  if (fixedIn && !isFixedIn(fixedIn)) {
    throw refused(`"${fixedIn}" is not a version. Use the pubspec.yaml form: 1.4.2 or 1.4.2+37.`);
  }
  const plain = encodeStatusNote({ text: null, fixedIn });
  const note = plain ? await encryptStatusNote(key, report.id, plain) : null;

  let response: Response;
  try {
    response = await fetcher(
      `${report.origin}/api/v1/reports/${encodeURIComponent(report.id)}/status`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          secret: toBase64url(await deriveStatusSecret(key)),
          status: input.status,
          ...(note ? { note: toBase64url(note) } : {}),
        }),
      }
    );
  } catch {
    throw new ReportError('network', `Could not reach ${report.origin} to set the status.`);
  }
  switch (response.status) {
    case 200:
      break;
    case 403:
      throw refused(
        'The key in this link does not match the report, so it cannot change its status.'
      );
    case 404:
      throw new ReportError(
        'not_found',
        `Report ${report.id} no longer exists (expired or removed).`
      );
    case 409: {
      const code = await errorCode(response);
      throw refused(
        code === 'not_enabled'
          ? "This report came from a build whose SDK did not turn the loop on, so the tester's app cannot be told."
          : 'The server refused this status change (409).'
      );
    }
    case 429:
      throw new ReportError(
        'rate_limited',
        'Too many status changes; wait a minute and try again.'
      );
    default:
      throw new ReportError('server', `The server answered ${response.status}; try again later.`);
  }

  const lines = [`Status of report ${report.id} set to "${input.status}".`];
  lines.push("The tester's app shows it the next time it checks.");
  if (fixedIn) {
    lines.push(
      `Once the tester's app is on version ${fixedIn} or newer, it asks them whether it works now; their answer (verified or reopened) shows in the viewer.`
    );
  } else if (input.status === 'fixed') {
    lines.push(
      'Pass fixed_in with the version that ships the fix so the tester is asked to confirm it.'
    );
  }
  return lines.join('\n');
}
