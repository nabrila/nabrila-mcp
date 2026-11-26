import { describe, expect, it } from 'vitest';
import { parseReportLink } from '../src/link.ts';
import { KEY, REPORT_ID } from './helpers.ts';

describe('parseReportLink', () => {
  it('keeps the key out of the download URL', () => {
    const link = parseReportLink(`https://nabrila.com/r/${REPORT_ID}#k=${KEY}`);
    expect(link).toEqual({
      id: REPORT_ID,
      origin: 'https://nabrila.com',
      key: KEY,
      downloadUrl: `https://nabrila.com/api/v1/reports/${REPORT_ID}`,
    });
  });

  it('accepts links wrapped by chat or Markdown, and a trailing slash', () => {
    expect(parseReportLink(` <https://nabrila.com/r/${REPORT_ID}/#k=${KEY}> `).key).toBe(KEY);
  });

  it('allows plain http only on this machine', () => {
    for (const host of ['localhost:5173', '127.0.0.1:8787', '[::1]:5173']) {
      expect(parseReportLink(`http://${host}/r/${REPORT_ID}#k=${KEY}`).origin).toBe(
        `http://${host}`
      );
    }
    expect(() => parseReportLink(`http://nabrila.com/r/${REPORT_ID}#k=${KEY}`)).toThrow(
      /only https/
    );
    expect(() => parseReportLink(`file:///r/${REPORT_ID}`)).toThrow(/only https/);
  });

  it('refuses what is not a report link', () => {
    expect(() => parseReportLink('not a link')).toThrow(/not a URL/);
    expect(() => parseReportLink(`https://nabrila.com/docs#k=${KEY}`)).toThrow(/\/r\/<id>/);
    expect(() => parseReportLink(`https://nabrila.com/r/short#k=${KEY}`)).toThrow(/malformed/);
    expect(() => parseReportLink(`https://u:p@nabrila.com/r/${REPORT_ID}`)).toThrow(/password/);
  });

  it('reports a missing key as null', () => {
    expect(parseReportLink(`https://nabrila.com/r/${REPORT_ID}`).key).toBeNull();
  });

  it('opens the public example with its published key', () => {
    const link = parseReportLink('https://nabrila.com/r/example');
    expect(link.downloadUrl).toBe('https://nabrila.com/example-report.nbr');
    expect(link.key).toBeTruthy();
  });
});
