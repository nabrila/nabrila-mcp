/**
 * The device of a report as people say it: `ios` + `Version 27.2 (Build 24B8117)` reads
 * `iOS 27.2`, with the build kept apart. Pure: no DOM, no Svelte.
 */

const PLATFORM_NAMES: Record<string, string> = {
  android: 'Android',
  chromeos: 'ChromeOS',
  fuchsia: 'Fuchsia',
  ios: 'iOS',
  linux: 'Linux',
  macos: 'macOS',
  windows: 'Windows',
};

export type SystemName = {
  /** `iOS 27.2`: what fits in a line. */
  short: string;
  /** The build of the system (`24B8117`), when the version string carries one. */
  build: string | null;
};

/** Each SDK tells it its own way, some with the system's name in front; the usual shapes are read. */
export function systemName(platform: string, osVersion: string): SystemName {
  const name = PLATFORM_NAMES[platform.trim().toLowerCase()] ?? platform.trim();
  const said = osVersion.trim();
  const named = said.toLowerCase().startsWith(`${name.toLowerCase()} `);
  const raw = named ? said.slice(name.length).trim() : said;
  const build = /\(\s*build\s+([^)]+)\)/i.exec(raw)?.[1]?.trim() ?? null;
  const version =
    raw
      .replace(/\(\s*build\s+[^)]+\)/i, '')
      .replace(/^version\s+/i, '')
      .trim() || null;
  return { short: [name, version].filter(Boolean).join(' '), build };
}

/** The same for whoever reads the report as text, with the build when it is known. */
export function systemText(platform: string, osVersion: string): string {
  const { short, build } = systemName(platform, osVersion);
  return build ? `${short} (build ${build})` : short;
}

/** How much the person enlarged or shrank the text, as a whole percent; 100 is normal. */
export const textScalePercent = (factor: number): number =>
  Number.isFinite(factor) && factor > 0 ? Math.round(factor * 100) : 100;
