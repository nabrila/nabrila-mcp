import { describe, expect, it } from 'vitest';
import { parseManifest, type ReportManifest } from '../engine/report-schema.ts';
import { splitAttachments, splitJsonSegment } from '../src/payload.ts';
import { baseManifest, jpeg, mp4, PNG } from './helpers.ts';

const manifest = (extra: Record<string, unknown>): ReportManifest => {
  const m = parseManifest({ ...baseManifest, ...extra });
  if (!m) throw new Error('bad manifest');
  return m;
};
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));

describe('splitJsonSegment', () => {
  it('cuts the JSON by its length prefix', () => {
    const parts = splitJsonSegment(new Uint8Array([0, 0, 0, 2, 0x7b, 0x7d, 9, 9]));
    expect(parts && [...parts.json]).toEqual([0x7b, 0x7d]);
    expect(parts && [...parts.rest]).toEqual([9, 9]);
  });

  it('refuses an empty or overflowing JSON segment', () => {
    expect(splitJsonSegment(new Uint8Array([0, 0, 0, 0]))).toBeNull();
    expect(splitJsonSegment(new Uint8Array([0, 0, 0, 9, 1]))).toBeNull();
    expect(splitJsonSegment(new Uint8Array([0, 0]))).toBeNull();
  });
});

describe('splitAttachments', () => {
  it('treats everything as the screenshot in reports made before the replay', () => {
    const out = splitAttachments(PNG, manifest({}));
    expect(out.image).toEqual(PNG);
    expect(out.replay).toBeNull();
  });

  it('cuts the PNG with screenshotBytes and keeps the MP4 after it', () => {
    const video = mp4(80);
    const m = manifest({
      screenshotBytes: PNG.length,
      replay: { format: 'mp4', bytes: 80, width: 360, height: 780, frames: [{ tMs: 100, vMs: 0 }] },
    });
    const out = splitAttachments(join(PNG, video), m);
    expect(out.image).toEqual(PNG);
    expect(out.replay?.format === 'mp4' && out.replay.video).toEqual(video);
  });

  it('splits still frames in order', () => {
    const frames = [jpeg(1, 30), jpeg(2, 50), jpeg(3, 40)];
    const m = manifest({
      screenshotBytes: PNG.length,
      replay: {
        format: 'images',
        frames: frames.map((f, i) => ({
          tMs: i * 500,
          bytes: f.length,
          format: 'jpeg',
          width: 10,
          height: 20,
        })),
      },
    });
    const out = splitAttachments(join(PNG, ...frames), m);
    expect(out.replay?.format === 'images' && out.replay.frames).toEqual(frames);
  });

  it('opens a replay without a screenshot (screenshotBytes 0)', () => {
    const video = mp4(40);
    const m = manifest({
      screenshotBytes: 0,
      replay: { format: 'mp4', bytes: 40, width: 360, height: 780, frames: [{ tMs: 0, vMs: 0 }] },
    });
    const out = splitAttachments(video, m);
    expect(out.image).toBeNull();
    expect(out.replay?.format).toBe('mp4');
  });

  it('drops what does not add up, never guessing', () => {
    const frames = [jpeg(1, 30), jpeg(2, 50)];
    const images = (bytes: number[]) => ({
      screenshotBytes: PNG.length,
      replay: {
        format: 'images',
        frames: bytes.map((b) => ({ tMs: 0, bytes: b, format: 'jpeg', width: 10, height: 20 })),
      },
    });
    // A wrong length shifts the next frame off its JPEG start.
    expect(splitAttachments(join(PNG, ...frames), manifest(images([31, 49]))).replay).toBeNull();
    // Frames longer than what is left.
    expect(splitAttachments(join(PNG, ...frames), manifest(images([30, 60]))).replay).toBeNull();
    // A screenshot longer than the payload drops both.
    expect(splitAttachments(PNG, manifest({ screenshotBytes: PNG.length + 1 }))).toEqual({
      image: null,
      replay: null,
    });
    // Bytes that are not an MP4.
    const fake = manifest({
      screenshotBytes: PNG.length,
      replay: { format: 'mp4', bytes: 40, width: 360, height: 780, frames: [{ tMs: 0, vMs: 0 }] },
    });
    expect(splitAttachments(join(PNG, jpeg(0, 40)), fake).replay).toBeNull();
  });
});
