/**
 * The `NBR1` envelope (architecture.md, section 3.4): what the SDK uploads and the viewer opens.
 *
 *   0..3   magic "NBR1"     4..4  version 0x01     5..5  flags (bit 0: JSON is gzip)
 *   6..17  iv (96 bits)     18..  AES-256-GCM ciphertext followed by its 16-byte tag
 *
 * Bytes 0..5 are the AAD. Inside, once decrypted: [uint32_be json_length][json][screenshot][replay].
 * The screenshot is a PNG or a JPEG: its own bytes say which, the manifest does not.
 * The replay is optional: one MP4 or one picture per frame, with lengths given by the manifest.
 */

export const MAX_ENVELOPE_BYTES = 2_097_152;
export const ENVELOPE_HEADER_BYTES = 18;

const MAGIC = [0x4e, 0x42, 0x52, 0x31];
const VERSION = 0x01;
const AAD_BYTES = 6;
const TAG_BYTES = 16;
const FLAG_GZIP = 0b0000_0001;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type EnvelopeProblem = 'too_small' | 'too_large' | 'magic' | 'version' | 'flags';

export type Envelope = {
  gzip: boolean;
  aad: Uint8Array;
  iv: Uint8Array;
  /** Ciphertext with the GCM tag at the end, as `crypto.subtle.decrypt` takes it. */
  sealed: Uint8Array;
};

/**
 * Checks the fixed part of an envelope. The upload API runs it on the first bytes to reject
 * garbage cheaply; it authenticates nothing (only the key can).
 */
export function headerProblem(head: Uint8Array): EnvelopeProblem | null {
  if (head.length < AAD_BYTES) return 'too_small';
  if (MAGIC.some((byte, i) => head[i] !== byte)) return 'magic';
  if (head[4] !== VERSION) return 'version';
  if ((head[5] ?? 0) & ~FLAG_GZIP) return 'flags';
  return null;
}

export function readEnvelope(
  bytes: Uint8Array
): { ok: true; envelope: Envelope } | { ok: false; problem: EnvelopeProblem } {
  if (bytes.length > MAX_ENVELOPE_BYTES) return { ok: false, problem: 'too_large' };
  const problem = headerProblem(bytes);
  if (problem) return { ok: false, problem };
  if (bytes.length < ENVELOPE_HEADER_BYTES + TAG_BYTES) return { ok: false, problem: 'too_small' };
  return {
    ok: true,
    envelope: {
      gzip: ((bytes[5] ?? 0) & FLAG_GZIP) !== 0,
      aad: bytes.subarray(0, AAD_BYTES),
      iv: bytes.subarray(AAD_BYTES, ENVELOPE_HEADER_BYTES),
      sealed: bytes.subarray(ENVELOPE_HEADER_BYTES),
    },
  };
}

/**
 * Whether `key` opens this envelope: GCM's tag fails for any other key. The key API runs it
 * before keeping a report key, so nobody can plant one that does not open the report.
 */
export async function keyOpensEnvelope(bytes: Uint8Array, key: Uint8Array): Promise<boolean> {
  const read = readEnvelope(bytes);
  if (!read.ok || key.length !== 32) return false;
  const { aad, iv, sealed } = read.envelope;
  try {
    const aes = await crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-GCM', false, [
      'decrypt',
    ]);
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv), additionalData: new Uint8Array(aad) },
      aes,
      new Uint8Array(sealed)
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Largest picture the viewer decodes. A PNG of a few KB can declare 60000×60000 pixels and
 * freeze the tab when painted, so the size in its header is checked before any decoding. The
 * SDK captures at most 1440 px on the longest side; 4096 px and 12 MP leave room and keep a
 * decoded picture under ~48 MB on a phone (AUD-16). A PNG of 16 bits per channel takes twice the
 * memory for each pixel, so it gets half the pixels.
 */
export const MAX_IMAGE_SIDE = 4096;
export const MAX_IMAGE_PIXELS = 12_000_000;

/** Width and height from the IHDR chunk, or null when the bytes are not a well-formed PNG start. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  // The first chunk must be IHDR: length 13, then the type, then width and height.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
}

const chunkType = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

/** Bits per channel, from the IHDR chunk. */
const pngDepth = (bytes: Uint8Array): number => bytes[24] ?? 0;

/**
 * A PNG that decodes into one picture: an animated one (an `acTL` chunk before the image data)
 * decodes every frame. 16 bits per channel is the most a PNG can have; Flutter sends it from a
 * phone with a wide-color screen. A file cut before its image data is left to the browser, which
 * just fails to show it.
 */
function isPlainPng(bytes: Uint8Array): boolean {
  if (pngDepth(bytes) > 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at, false)) {
    const type = chunkType(bytes, at + 4);
    if (type === 'acTL') return false;
    if (type === 'IDAT' || type === 'IEND') return true;
  }
  return true;
}

/**
 * Width and height from the first SOF marker of a JPEG, or null when the bytes are not a JPEG
 * whose size can be read before the image data starts.
 */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1] ?? 0;
    // Fill bytes and markers without a length.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2;
      continue;
    }
    // Image data or the end before any frame header: nothing to measure.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0);
    if (length < 2) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      // 12-bit samples double the memory and few browsers decode them.
      if (bytes[i + 4] !== 8) return null;
      const height = ((bytes[i + 5] ?? 0) << 8) | (bytes[i + 6] ?? 0);
      const width = ((bytes[i + 7] ?? 0) << 8) | (bytes[i + 8] ?? 0);
      return { width, height };
    }
    i += 2 + length;
  }
  return null;
}

const fitsToPaint = (
  size: { width: number; height: number } | null,
  maxPixels = MAX_IMAGE_PIXELS
): boolean =>
  size !== null &&
  size.width > 0 &&
  size.height > 0 &&
  size.width <= MAX_IMAGE_SIDE &&
  size.height <= MAX_IMAGE_SIDE &&
  size.width * size.height <= maxPixels;

/** The size a picture really has, whatever the manifest says of it; null when it is not one. */
export const imageSize = (bytes: Uint8Array): { width: number; height: number } | null =>
  pngSize(bytes) ?? jpegSize(bytes);

/** A screenshot or replay PNG that is safe to hand to the browser; the MCP server uses it too. */
export const isPaintablePng = (bytes: Uint8Array): boolean =>
  fitsToPaint(pngSize(bytes), pngDepth(bytes) > 8 ? MAX_IMAGE_PIXELS / 2 : MAX_IMAGE_PIXELS) &&
  isPlainPng(bytes);

/** A JPEG with a readable size within the limits and 8-bit samples; shared with the MCP. */
export const isPaintableJpeg = (bytes: Uint8Array): boolean => fitsToPaint(jpegSize(bytes));

/** What a screenshot is, read from its bytes; null when it is not a picture safe to paint. */
export const screenshotType = (bytes: Uint8Array): 'image/png' | 'image/jpeg' | null => {
  if (isPaintablePng(bytes)) return 'image/png';
  return isPaintableJpeg(bytes) ? 'image/jpeg' : null;
};

/** An MP4 starts with its `ftyp` box; anything else is not given to the video element. */
const isMp4 = (bytes: Uint8Array): boolean =>
  bytes.length >= 8 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp';

/**
 * Splits the decrypted payload into the JSON segment (as it travels) and what follows it: the
 * screenshot and, in newer reports, the replay. `splitMedia` cuts that second part once the
 * manifest says how long each piece is.
 */
export function splitPayload(
  plain: Uint8Array
): { ok: true; json: Uint8Array; media: Uint8Array } | { ok: false } {
  if (plain.length < 4) return { ok: false };
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const jsonLength = view.getUint32(0, false);
  if (jsonLength === 0 || jsonLength > plain.length - 4) return { ok: false };
  return {
    ok: true,
    json: plain.subarray(4, 4 + jsonLength),
    media: plain.subarray(4 + jsonLength),
  };
}

/** The lengths the manifest declares; `ReportManifest` fits this shape. */
export type MediaLayout = {
  screenshotBytes: number | null;
  replay:
    | { format: 'mp4'; bytes: number }
    | { format: 'images'; frames: readonly { bytes: number; format: 'jpeg' | 'png' }[] }
    | null;
};

/** The replay as it sits in the payload; a picture that is unsafe to paint is null. */
export type ReplayBlobs =
  { format: 'mp4'; video: Uint8Array } | { format: 'images'; frames: (Uint8Array | null)[] };

function cutReplay(tail: Uint8Array, replay: MediaLayout['replay']): ReplayBlobs | null {
  if (!replay) return null;
  if (replay.format === 'mp4') {
    return replay.bytes === tail.length && isMp4(tail) ? { format: 'mp4', video: tail } : null;
  }
  const total = replay.frames.reduce((sum, frame) => sum + frame.bytes, 0);
  if (total !== tail.length || replay.frames.length === 0) return null;
  let offset = 0;
  const frames = replay.frames.map((frame) => {
    const bytes = tail.subarray(offset, offset + frame.bytes);
    offset += frame.bytes;
    const paintable = frame.format === 'png' ? isPaintablePng(bytes) : isPaintableJpeg(bytes);
    return paintable ? bytes : null;
  });
  return frames.some((frame) => frame !== null) ? { format: 'images', frames } : null;
}

/**
 * Cuts the screenshot and the replay out of what follows the JSON. Without `screenshotBytes`
 * (reports made before the replay) everything is the screenshot. When the declared lengths do
 * not add up exactly, the replay is dropped and the screenshot kept. An image that is neither a
 * PNG nor a JPEG, or is too large to paint safely, is dropped too. Never throws.
 */
export function splitMedia(
  media: Uint8Array,
  layout: MediaLayout
): { image: Uint8Array | null; replay: ReplayBlobs | null } {
  const shotLength = layout.screenshotBytes;
  if (shotLength === null) return { image: screenshotType(media) ? media : null, replay: null };
  if (shotLength > media.length) return { image: null, replay: null };
  const shot = media.subarray(0, shotLength);
  return {
    image: screenshotType(shot) ? shot : null,
    replay: cutReplay(media.subarray(shotLength), layout.replay),
  };
}
