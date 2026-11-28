/** Reports opened in this session, kept in memory (never on disk) for the follow-up tools. */
import { correlate } from '../engine/timeline-correlator.ts';
import { problems } from './errors.ts';
import type { OpenedReport } from './format.ts';
import { looksLikeLink, parseReportLink } from './link.ts';
import { decryptReport, downloadReport, type Fetcher } from './open-report.ts';

/** The oldest report is forgotten first. */
const MAX_OPEN_REPORTS = 20;

export class ReportStore {
  readonly #open = new Map<string, OpenedReport>();
  readonly #fetch: Fetcher;

  constructor(fetcher: Fetcher) {
    this.#fetch = fetcher;
  }

  async openLink(input: string): Promise<OpenedReport> {
    const link = parseReportLink(input);
    const cached = this.#open.get(link.id);
    if (cached) return cached;
    const download = await downloadReport(this.#fetch, link);
    if (!link.key) throw problems.missingKey();
    const decrypted = await decryptReport(download.bytes, link.key);
    const report: OpenedReport = {
      ...decrypted,
      id: link.id,
      origin: link.origin,
      key: link.key,
      expiresAt: download.expiresAt,
      custody: download.custody,
      correlation: correlate(decrypted.manifest.events),
    };
    this.#open.set(link.id, report);
    while (this.#open.size > MAX_OPEN_REPORTS) {
      const oldest = this.#open.keys().next().value;
      if (oldest === undefined) break;
      this.#open.delete(oldest);
    }
    return report;
  }

  /** By id when it is already open, or by full link (opening it). */
  async get(idOrLink: string): Promise<OpenedReport> {
    if (looksLikeLink(idOrLink)) return this.openLink(idOrLink);
    const report = this.#open.get(idOrLink.trim());
    if (!report) throw problems.notOpen(idOrLink.trim());
    return report;
  }
}
