/**
 * Writes a report's replay to a private temp folder so an agent (or ffmpeg) can look at it.
 * The files are decrypted content: the folder is readable only by the current user.
 */
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { holdLines } from '../engine/performance-text.ts';
import { unstacked } from '../engine/replay-timeline.ts';
import type { ReplayMeta } from '../engine/report-schema.ts';
import { DATA_NOTICE, secs, type OpenedReport } from './format.ts';

/** Frames handed to the agent as images: enough to see the story, not to flood the context. */
export const PREVIEW_FRAMES = 6;

export type ReplayOutput = {
  text: string;
  previews: { data: string; mimeType: 'image/jpeg' | 'image/png' }[];
};

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** Indexes of `count` evenly spaced items out of `total`, first and last included. */
export function evenlySpaced(total: number, count: number): number[] {
  if (total <= count) return Array.from({ length: total }, (_, i) => i);
  return Array.from({ length: count }, (_, i) => Math.round((i * (total - 1)) / (count - 1)));
}

/** Why there are fewer pictures at some moment, so a gap is not read as a frozen app. */
function heldBack(replay: ReplayMeta): string[] {
  const lines = holdLines(replay).map(({ line }) => `  ${line}`);
  return lines.length === 0 ? [] : ['When the phone recorded less:', ...lines, ''];
}

async function privateDir(root: string, id: string): Promise<string> {
  const dir = join(root, id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  return dir;
}

export async function writeReplay(
  report: OpenedReport,
  root: string
): Promise<ReplayOutput | null> {
  const meta = report.manifest.replay;
  const blobs = report.replay;
  if (!meta || !blobs) return null;
  const dir = await privateDir(root, report.id);

  if (meta.format === 'mp4' && blobs.format === 'mp4') {
    const file = join(dir, 'replay.mp4');
    await writeFile(file, blobs.video, { mode: 0o600 });
    const rows = unstacked(meta.frames).map(
      (f, i) => `  frame ${i + 1}: t=${secs(f.tMs)} -> video ${secs(f.vMs)}`
    );
    const text = [
      DATA_NOTICE,
      '',
      `Replay of report ${report.id}: MP4 ${meta.width}x${meta.height}, ${meta.frames.length} frames, ${meta.bytes} bytes.`,
      `File: ${file}`,
      'Each frame: t (same clock as the events, see get_events) -> position in the video (idle pauses are shortened):',
      ...rows,
      '',
      ...heldBack(meta),
      'To look at one moment, extract a frame, e.g.:',
      `  ffmpeg -ss <video seconds> -i "${file}" -frames:v 1 frame.png`,
    ].join('\n');
    return { text, previews: [] };
  }

  if (meta.format === 'images' && blobs.format === 'images') {
    const width = String(meta.frames.length).length;
    const available = meta.frames.flatMap((frame, i) => {
      const bytes = blobs.frames[i];
      return bytes ? [{ frame, i, bytes }] : [];
    });
    const files = await Promise.all(
      available.map(async ({ frame, i, bytes }) => {
        const ext = frame.format === 'jpeg' ? 'jpg' : 'png';
        const file = join(
          dir,
          `frame-${pad(i + 1, width)}-t${pad(Math.round(frame.tMs), 6)}ms.${ext}`
        );
        await writeFile(file, bytes, { mode: 0o600 });
        return file;
      })
    );
    const picks = evenlySpaced(available.length, PREVIEW_FRAMES);
    const text = [
      DATA_NOTICE,
      '',
      `Replay of report ${report.id}: ${available.length} still frames in ${dir}`,
      'Each frame with t (same clock as the events, see get_events):',
      ...available.map(
        ({ frame: f }, i) =>
          `  ${picks.includes(i) ? '*' : ' '} t=${secs(f.tMs)} ${f.width}x${f.height} ${files[i]}`
      ),
      '',
      ...heldBack(meta),
      `Frames marked * (${picks.length}) are attached below as images, in order.`,
    ].join('\n');
    const previews = picks.map((i) => ({
      data: Buffer.from(available[i]!.bytes).toString('base64'),
      mimeType:
        available[i]!.frame.format === 'jpeg' ? ('image/jpeg' as const) : ('image/png' as const),
    }));
    return { text, previews };
  }
  return null;
}
