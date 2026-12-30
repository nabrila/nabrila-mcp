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
      fresh: false,
    });
  });

  it('knows a link shared as it was sent, and keeps that out of the download URL too', () => {
    const id = REPORT_ID.slice(0, 22);
    const at = Math.floor(Date.now() / 1000);
    const link = parseReportLink(`https://nabrila.com/r/${id}#k=${KEY}&at=${at}`);
    expect(link).toMatchObject({ fresh: true, key: KEY });
    expect(link.downloadUrl).toBe(`https://nabrila.com/api/v1/reports/${id}`);
    const old = parseReportLink(`https://nabrila.com/r/${id}#k=${KEY}&at=${at - 8 * 86_400}`);
    expect(old.fresh).toBe(false);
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

  it('opens only nabrila.com, this machine and the origin in NABRILA_ORIGIN', () => {
    const link = `/r/${REPORT_ID}#k=${KEY}`;
    for (const origin of [
      'https://evil.example',
      'https://nabrila.com.evil.example',
      'https://www.nabrila.com',
    ]) {
      expect(() => parseReportLink(`${origin}${link}`, {})).toThrow(/only links to/);
    }
    expect(() => parseReportLink(`https://nabrila.test${link}`, {})).toThrow(/NABRILA_ORIGIN/);
    // Any port on this machine.
    expect(parseReportLink(`http://localhost:3000${link}`, {}).origin).toBe(
      'http://localhost:3000'
    );
    expect(parseReportLink(`http://127.0.0.1${link}`, {}).origin).toBe('http://127.0.0.1');
  });

  it('adds one origin with NABRILA_ORIGIN, and only that one', () => {
    const env = { NABRILA_ORIGIN: 'https://nabrila.example.com/' };
    const link = `/r/${REPORT_ID}#k=${KEY}`;
    expect(parseReportLink(`https://nabrila.example.com${link}`, env).downloadUrl).toBe(
      `https://nabrila.example.com/api/v1/reports/${REPORT_ID}`
    );
    expect(() => parseReportLink(`https://other.example.com${link}`, env)).toThrow(/only links to/);
    // A value that is not an origin adds nothing.
    for (const bad of ['', 'nabrila.example.com', 'http://nabrila.example.com', 'javascript:1']) {
      expect(() =>
        parseReportLink(`https://nabrila.example.com${link}`, { NABRILA_ORIGIN: bad })
      ).toThrow(/only links to/);
    }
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

  it('accepts a link under a language, like the example page', () => {
    const link = parseReportLink('https://nabrila.com/en/r/example');
    expect(link.id).toBe('example');
    expect(link.downloadUrl).toBe('https://nabrila.com/example-report.nbr');
    expect(parseReportLink(`https://nabrila.com/pt/r/${REPORT_ID}#k=${KEY}`).id).toBe(REPORT_ID);
    expect(() => parseReportLink(`https://nabrila.com/fr/r/${REPORT_ID}#k=${KEY}`)).toThrow(
      /\/r\/<id>/
    );
  });

  it('opens the public example with its published key', () => {
    const link = parseReportLink('https://nabrila.com/r/example');
    expect(link.downloadUrl).toBe('https://nabrila.com/example-report.nbr');
    expect(link.key).toBeTruthy();
  });
});
