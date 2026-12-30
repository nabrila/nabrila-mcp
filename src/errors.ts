/** Problems a tool can hit, each with a message an agent can relay to a person as is. */

export class ReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportError';
  }
}

export const LINK_SHAPE = 'https://nabrila.com/r/<id>#k=<key>';

export const problems = {
  missingKey: () =>
    new ReportError(
      `The link has no key. Nabrila reports are end-to-end encrypted and the key travels only after "#k=" in the link (${LINK_SHAPE}). Ask for the full link, including everything after "#".`
    ),
  notFound: () =>
    new ReportError(
      'Report not found. The link may be mistyped or cut, or the report was never uploaded.'
    ),
  notArrived: () =>
    new ReportError(
      'This report has not arrived yet: the phone that sent it may still be uploading it or be offline, so try the same link again in a minute.'
    ),
  expired: () =>
    new ReportError(
      'This report has expired and its encrypted file was deleted. Ask the tester to send a new report.'
    ),
  removed: () =>
    new ReportError(
      'This report was removed: its owner deleted it or it was taken down. Ask the tester to send a new report.'
    ),
  rateLimited: () =>
    new ReportError(
      'Nabrila is limiting requests from this network right now. Wait a minute and try again.'
    ),
  network: (detail: string) => new ReportError(`Could not download the report: ${detail}.`),
  server: (status: number) =>
    new ReportError(`The Nabrila server answered with HTTP ${status}. Try again later.`),
  invalid: () =>
    new ReportError(
      'The downloaded file is not a readable Nabrila report (damaged, or made by an SDK version this server does not understand).'
    ),
  tooLarge: () => new ReportError('The report is larger than Nabrila allows and was not opened.'),
  wrongKey: () =>
    new ReportError(
      'The key in the link does not open this report. Check that the whole link was copied, including every character after "#k=".'
    ),
  notOpen: (id: string) =>
    new ReportError(
      `Report "${id}" is not open in this session. Call open_report with its full link first (${LINK_SHAPE}).`
    ),
};
