/**
 * Splits a decrypted payload: `[u32 BE json_length][json][png (screenshotBytes)][replay blobs]`.
 *
 * TEMPORARY: `splitPayload` in engine/envelope.ts still treats everything after the
 * JSON as the PNG. Once it cuts the PNG with `screenshotBytes` and splits the replay blobs,
 * this module should be replaced by the shared one.
 */
import { isPaintableJpeg, isPaintablePng } from '../engine/envelope.ts';
import type { ReportManifest } from '../engine/report-schema.ts';

export type ReplayBlobs =
  { format: 'mp4'; video: Uint8Array } | { format: 'images'; frames: Uint8Array[] };

export type Attachments = { image: Uint8Array | null; replay: ReplayBlobs | null };

/** The JSON segment as it travels (maybe gzip) and the bytes after it. */
export function splitJsonSegment(plain: Uint8Array): { json: Uint8Array; rest: Uint8Array } | null {
  if (plain.length < 4) return null;
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const jsonLength = view.getUint32(0, false);
  if (jsonLength === 0 || jsonLength > plain.length - 4) return null;
  return { json: plain.subarray(4, 4 + jsonLength), rest: plain.subarray(4 + jsonLength) };
}

/** ISO BMFF: the first box of an MP4 is `ftyp`. */
const isMp4 = (b: Uint8Array) =>
  b.length > 8 && String.fromCharCode(b[4] ?? 0, b[5] ?? 0, b[6] ?? 0, b[7] ?? 0) === 'ftyp';

function replayBlobs(blobs: Uint8Array, meta: ReportManifest['replay']): ReplayBlobs | null {
  if (!meta) return null;
  if (meta.format === 'mp4') {
    if (blobs.length < meta.bytes) return null;
    const video = blobs.subarray(0, meta.bytes);
    return isMp4(video) ? { format: 'mp4', video } : null;
  }
  const frames: Uint8Array[] = [];
  let at = 0;
  for (const frame of meta.frames) {
    if (at + frame.bytes > blobs.length) return null;
    const bytes = blobs.subarray(at, at + frame.bytes);
    at += frame.bytes;
    // One frame with the wrong length shifts every frame after it: drop the whole replay. Each
    // picture follows the viewer's rule (size, megapixels, bit depth, no animation).
    const paintable = frame.format === 'jpeg' ? isPaintableJpeg(bytes) : isPaintablePng(bytes);
    if (!paintable) return null;
    frames.push(bytes);
  }
  return { format: 'images', frames };
}

/**
 * The screenshot and the replay. Anything that does not add up is dropped, never guessed: the
 * report still opens with its events.
 */
export function splitAttachments(rest: Uint8Array, manifest: ReportManifest): Attachments {
  const cut = manifest.screenshotBytes;
  // Reports made before the replay: everything after the JSON is the screenshot.
  if (cut === null) return { image: isPaintablePng(rest) ? rest : null, replay: null };
  if (cut > rest.length) return { image: null, replay: null };
  const png = rest.subarray(0, cut);
  return {
    image: cut > 0 && isPaintablePng(png) ? png : null,
    replay: replayBlobs(rest.subarray(cut), manifest.replay),
  };
}
