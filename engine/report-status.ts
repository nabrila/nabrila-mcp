/**
 * Closing the loop with the tester, zero-knowledge. Both the SDK and the viewer hold the report
 * key; from it they derive a status secret (HKDF-SHA256, info `nabrila-status-v1`). The SDK
 * uploads only the secret's SHA-256, and whoever has the link proves it by sending the secret.
 * The tester's answer is proved apart (D34): the phone makes a random verdict secret for each
 * report, never puts it in the link, and uploads only its SHA-256.
 * A note to the tester is sealed with the report key, so the server keeps bytes it cannot read.
 * Web Crypto only; `packages/nabrila/test/vectors/status.json` pins the bytes for the Dart side.
 */
import { fromBase64url } from './base64url';
import { isReportId } from './report-rules';

/**
 * `verified` and `reopened` are the tester's answer once their app has the version the team
 * named: it works now, or it still fails. Only the tester's phone can send them (D34, 0032).
 */
export const LOOP_STATUSES = [
  'open',
  'fixed',
  'needs_info',
  'wont_fix',
  'verified',
  'reopened',
] as const;
export type LoopStatus = (typeof LOOP_STATUSES)[number];

/** What the team answers, from the viewer or a coding agent. */
export const TEAM_STATUSES = ['fixed', 'needs_info', 'wont_fix'] as const;
export type TeamStatus = (typeof TEAM_STATUSES)[number];

export const isTeamStatus = (value: unknown): value is TeamStatus =>
  TEAM_STATUSES.some((status) => status === value);

/** What proving the link allows: the team's answers, and going back to `open`. */
const LINK_STATUSES = ['open', ...TEAM_STATUSES] as const;
type LinkStatus = (typeof LINK_STATUSES)[number];
const isLinkStatus = (value: unknown): value is LinkStatus =>
  LINK_STATUSES.some((status) => status === value);

/** The tester's answer, proved with the verdict secret only their phone has. */
const VERDICTS = ['verified', 'reopened'] as const;
export type Verdict = (typeof VERDICTS)[number];
const isVerdict = (value: unknown): value is Verdict => VERDICTS.some((status) => status === value);

export const isLoopStatus = (value: unknown): value is LoopStatus =>
  LOOP_STATUSES.some((status) => status === value);

/** Header of `POST /api/v1/reports` with `base64url(SHA-256(statusSecret))`. */
export const STATUS_HASH_HEADER = 'x-nabrila-status';
/** Header of `POST /api/v1/reports` with `base64url(SHA-256(verdictSecret))` (D34). */
export const VERDICT_HASH_HEADER = 'x-nabrila-verdict';
/** Ids the SDK may ask about at once. */
export const MAX_STATUS_IDS = 50;
/** A sealed note: 12-byte IV, the text and the 16-byte tag, in 2 KB. */
export const MAX_SEALED_NOTE_BYTES = 2048;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Longest note clear text in UTF-8 bytes that still fits sealed. */
export const MAX_NOTE_TEXT_BYTES = MAX_SEALED_NOTE_BYTES - IV_BYTES - TAG_BYTES;
/**
 * Longest note a person may write. Once cleaned, a character takes at most 3 bytes in the JSON
 * (a BMP character in UTF-8; `\n`, `\"` and `\\` take 2), so 480 of them and a version fit.
 */
export const MAX_NOTE_CHARS = 480;

const INFO = 'nabrila-status-v1';
const encoder = new TextEncoder();

/** A copy backed by a plain ArrayBuffer, the only kind Web Crypto accepts. */
const own = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

/** HKDF-SHA256 of the 32-byte report key, empty salt, 32 bytes out. */
export async function deriveStatusSecret(reportKey: Uint8Array): Promise<Uint8Array> {
  if (reportKey.length !== 32) throw new Error('report key must be 32 bytes');
  const base = await crypto.subtle.importKey('raw', own(reportKey), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(INFO) },
    base,
    256
  );
  return new Uint8Array(bits);
}

export async function statusHash(secret: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', own(secret)));
}

/** The note's AAD ties it to one report: a note copied to another report does not open. */
const noteAad = (id: string) => encoder.encode(`${INFO}:${id}`);

async function noteKey(reportKey: Uint8Array, use: 'encrypt' | 'decrypt') {
  return crypto.subtle.importKey('raw', own(reportKey), 'AES-GCM', false, [use]);
}

/**
 * Seals a note to the tester: `iv || ciphertext+tag`. Null when the text is empty or too long.
 * The IV is random unless a test passes one.
 */
export async function encryptStatusNote(
  reportKey: Uint8Array,
  id: string,
  text: string,
  iv: Uint8Array = crypto.getRandomValues(new Uint8Array(IV_BYTES))
): Promise<Uint8Array | null> {
  const plain = encoder.encode(text);
  if (plain.length === 0 || plain.length > MAX_NOTE_TEXT_BYTES || iv.length !== IV_BYTES) {
    return null;
  }
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: own(iv), additionalData: noteAad(id), tagLength: 128 },
    await noteKey(reportKey, 'encrypt'),
    plain
  );
  const out = new Uint8Array(IV_BYTES + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), IV_BYTES);
  return out;
}

/** The note's text, or null when it does not open with this key and id. */
export async function decryptStatusNote(
  reportKey: Uint8Array,
  id: string,
  sealed: Uint8Array
): Promise<string | null> {
  if (sealed.length <= IV_BYTES + TAG_BYTES || sealed.length > MAX_SEALED_NOTE_BYTES) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: own(sealed.subarray(0, IV_BYTES)),
        additionalData: noteAad(id),
        tagLength: 128,
      },
      await noteKey(reportKey, 'decrypt'),
      own(sealed.subarray(IV_BYTES))
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch {
    return null;
  }
}

/**
 * A version as Flutter writes it in `pubspec.yaml`: `1.4.2`, `1.4.2+37`, or a build number
 * alone (`+37`, `37`) when the team only counts builds.
 */
const FIXED_IN_RX = /^(?:\d{1,6}(?:\.\d{1,6}){0,3}(?:\+\d{1,9})?|\+?\d{1,9})$/;
export const MAX_FIXED_IN = 40;

export const isFixedIn = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_FIXED_IN && FIXED_IN_RX.test(value);

/** What the team tells the tester, sealed with the report key: a text and the fixing version. */
export type StatusNote = { text: string | null; fixedIn: string | null };

/**
 * The note's clear text: `{"v":1,"text":…,"fixedIn":…}`, or null when there is nothing to say.
 * Throws on a version that is not one, so a typo never reaches the tester's phone.
 */
export function encodeStatusNote(note: StatusNote): string | null {
  // Control characters and lone surrogates escape to six bytes each in JSON; they carry nothing
  // a tester needs, so they go and the size stays predictable.
  const text =
    note.text
      ?.toWellFormed()
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
      .trim() || null;
  if (text && text.length > MAX_NOTE_CHARS) throw new Error('note is too long');
  const fixedIn = note.fixedIn?.trim() || null;
  if (fixedIn && !isFixedIn(fixedIn)) throw new Error('fixedIn is not a version');
  if (!text && !fixedIn) return null;
  return JSON.stringify({ v: 1, ...(text ? { text } : {}), ...(fixedIn ? { fixedIn } : {}) });
}

/** The opened note. A note sealed before 0030 is plain text, and still reads as one. */
export function decodeStatusNote(plain: string): StatusNote {
  try {
    const value: unknown = JSON.parse(plain);
    if (typeof value === 'object' && value !== null && Reflect.get(value, 'v') === 1) {
      const text = Reflect.get(value, 'text');
      const fixedIn = Reflect.get(value, 'fixedIn');
      return {
        text: typeof text === 'string' && text.trim() ? text : null,
        fixedIn: isFixedIn(fixedIn) ? fixedIn : null,
      };
    }
  } catch {
    // Plain text.
  }
  return { text: plain, fixedIn: null };
}

/** A hash from an upload header (status or verdict), or null for anything not 32 bytes. */
export function parseHashHeader(header: string | null): Uint8Array | null {
  const bytes = header ? fromBase64url(header.trim()) : null;
  return bytes && bytes.length === 32 ? bytes : null;
}

/** Proving the link: the team, or anyone the link reached. */
export type TeamUpdate = {
  kind: 'team';
  secret: Uint8Array;
  status: LinkStatus;
  note: Uint8Array | null;
};
/** The tester's answer about the `fixed` of `askedAt`. */
export type VerdictUpdate = {
  kind: 'verdict';
  verdict: Uint8Array;
  status: Verdict;
  askedAt: string;
};
export type StatusUpdate = TeamUpdate | VerdictUpdate;

const bytes32 = (value: unknown): Uint8Array | null => {
  const bytes = typeof value === 'string' ? fromBase64url(value) : null;
  return bytes && bytes.length === 32 ? bytes : null;
};

/** An ISO 8601 time with a zone, as the API returns `updatedAt`. */
const ISO_TIME_RX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

const field = (input: unknown, name: string): unknown =>
  typeof input === 'object' && input !== null ? Reflect.get(input, name) : undefined;

/**
 * The body of `POST /api/v1/reports/{id}/status`, or null when it is not valid. A `verdict`
 * makes it the tester's answer, which carries no note; a `secret` makes it the team's.
 */
export function parseStatusUpdate(input: unknown): StatusUpdate | null {
  const status = field(input, 'status');
  if (field(input, 'verdict') !== undefined) {
    const verdict = bytes32(field(input, 'verdict'));
    const askedAt = field(input, 'askedAt');
    if (!verdict || !isVerdict(status) || typeof askedAt !== 'string') return null;
    if (!ISO_TIME_RX.test(askedAt) || Number.isNaN(Date.parse(askedAt))) return null;
    return { kind: 'verdict', verdict, status, askedAt };
  }
  const secret = bytes32(field(input, 'secret'));
  if (!secret || !isLinkStatus(status)) return null;
  const noteText = field(input, 'note');
  if (noteText === undefined || noteText === null)
    return { kind: 'team', secret, status, note: null };
  const note = typeof noteText === 'string' ? fromBase64url(noteText) : null;
  if (!note || note.length <= IV_BYTES + TAG_BYTES || note.length > MAX_SEALED_NOTE_BYTES) {
    return null;
  }
  return { kind: 'team', secret, status, note };
}

/**
 * The ids of `POST /api/v1/reports/status`. Null when the list is missing or too long; ids that
 * cannot be report ids are dropped, like unknown ones, and repeats are asked once.
 */
export function parseStatusIds(input: unknown): string[] | null {
  const ids = field(input, 'ids');
  if (!Array.isArray(ids) || ids.length > MAX_STATUS_IDS) return null;
  const valid = ids.filter((id): id is string => typeof id === 'string' && isReportId(id));
  return [...new Set(valid)];
}
