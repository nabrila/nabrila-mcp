/** Problems a tool can hit, each with a message an agent can relay to a person as is. */

export type ProblemCode =
  | 'bad_link'
  | 'missing_key'
  | 'not_found'
  | 'expired'
  | 'removed'
  | 'rate_limited'
  | 'network'
  | 'server'
  | 'invalid'
  | 'too_large'
  | 'wrong_key'
  | 'not_open'
  | 'no_event'
  | 'flutter_missing'
  | 'symbols_missing'
  | 'symbolize_failed'
  | 'git_missing'
  | 'git_failed'
  | 'not_a_repo'
  | 'unknown_commit'
  | 'ambiguous_commit'
  | 'repo_missing'
  | 'repo_outside'
  | 'status_refused';

export class ReportError extends Error {
  readonly code: ProblemCode;

  constructor(code: ProblemCode, message: string) {
    super(message);
    this.name = 'ReportError';
    this.code = code;
  }
}

export const LINK_SHAPE = 'https://nabrila.com/r/<id>#k=<key>';

export const problems = {
  missingKey: () =>
    new ReportError(
      'missing_key',
      `The link has no key. Nabrila reports are end-to-end encrypted and the key travels only after "#k=" in the link (${LINK_SHAPE}). Ask for the full link, including everything after "#".`
    ),
  notFound: () =>
    new ReportError(
      'not_found',
      'Report not found. The link may be mistyped or cut, or the report was never uploaded.'
    ),
  expired: () =>
    new ReportError(
      'expired',
      'This report has expired and its encrypted file was deleted. Ask the tester to send a new report.'
    ),
  removed: () =>
    new ReportError(
      'removed',
      'This report was removed: its owner deleted it or it was taken down. Ask the tester to send a new report.'
    ),
  rateLimited: () =>
    new ReportError(
      'rate_limited',
      'Nabrila is limiting requests from this network right now. Wait a minute and try again.'
    ),
  network: (detail: string) =>
    new ReportError('network', `Could not download the report: ${detail}.`),
  server: (status: number) =>
    new ReportError('server', `The Nabrila server answered with HTTP ${status}. Try again later.`),
  invalid: () =>
    new ReportError(
      'invalid',
      'The downloaded file is not a readable Nabrila report (damaged, or made by an SDK version this server does not understand).'
    ),
  tooLarge: () =>
    new ReportError('too_large', 'The report is larger than Nabrila allows and was not opened.'),
  wrongKey: () =>
    new ReportError(
      'wrong_key',
      'The key in the link does not open this report. Check that the whole link was copied, including every character after "#k=".'
    ),
  notOpen: (id: string) =>
    new ReportError(
      'not_open',
      `Report "${id}" is not open in this session. Call open_report with its full link first (${LINK_SHAPE}).`
    ),
};
