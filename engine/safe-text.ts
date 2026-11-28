/**
 * Cleaning for text that comes from someone else's phone and ends up on a screen, in a URL, in
 * Markdown or in a prompt for a coding agent. Pure: no DOM, no Svelte.
 */

/** A high surrogate without its low half, or a low one without its high half. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Lone UTF-16 surrogates become U+FFFD, like `String.prototype.toWellFormed` (ES2024, not in
 * every target yet). Half an emoji makes `encodeURIComponent` throw (CL-03).
 */
export const wellFormed = (value: string): string => value.replace(LONE_SURROGATE, '�');

/**
 * Characters that are invisible or reorder text: every control (`Cc`) except tab and line feed,
 * every format character (`Cf`: bidi overrides and isolates, zero-width space, BOM, Arabic and
 * Egyptian format marks, Unicode tags…) and every default-ignorable code point (variation
 * selectors, Hangul and Khmer fillers, the reserved U+E0080–E0FFF…). They let a report show one
 * thing and hold another ("Trojan Source"), or hide instructions for a coding agent in text that
 * looks harmless. ZWNJ and ZWJ stay: emoji and several scripts need them. VS15 and VS16 (text or
 * emoji style) stay too, but only one in a row, so they cannot carry a message.
 * `is_clean_text` in the database follows the same list.
 */
// The rule below reads the property classes as joined sequences; each code point is matched alone.
const HIDDEN_CHARS =
  // oxlint-disable-next-line no-misleading-character-class
  /(?![\t\n\u200c\u200d\ufe0e\ufe0f])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const STYLE_SELECTOR_RUN = /(\u{fe0e}|\u{fe0f})(?:\u{fe0e}|\u{fe0f})+/gu;
/** CR LF, CR, NEL, line separator and paragraph separator: each one a plain line feed. */
const LINE_BREAKS = /\r\n|[\r\u0085\u2028\u2029]/g;

/**
 * Removes the characters above. Line breaks become `\n` first, so nothing reading lines (an
 * indent, a quote) can be fooled by a `\r` or U+2028. Lone surrogates are mended before
 * anything is removed, so the filter only ever drops whole code points and one pass is enough:
 * removing a character can never join two halves into a hidden one (`\udb40` + ZWSP + `\udc49`
 * would otherwise become the tag U+E0049, CL-09).
 */
export const visibleText = (value: string): string =>
  wellFormed(value)
    .replace(LINE_BREAKS, '\n')
    .replace(HIDDEN_CHARS, '')
    .replace(STYLE_SELECTOR_RUN, '$1');

/** A run of backticks longer than any inside `value` (at least three), to fence it. */
export const fenceFor = (value: string): string =>
  '`'.repeat(Math.max(3, ...Array.from(value.matchAll(/`+/g), (run) => run[0].length + 1)));

/** Report data as a fenced block that nothing inside it can close. */
export function fenced(value: string, lang = 'text'): string {
  const fence = fenceFor(value);
  return `${fence}${lang}\n${value}\n${fence}`;
}

/** Every run of whitespace, line breaks included, as one space. */
export const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** The first `max` UTF-16 units, one less when the cut would leave half of an emoji. */
export function headOf(value: string, max: number): string {
  const head = value.slice(0, Math.max(0, max));
  return /[\ud800-\udbff]$/.test(head) ? head.slice(0, -1) : head;
}

/** At most `max` units plus `…` when something was cut; never half of an emoji. */
export const clip = (value: string, max: number): string =>
  value.length > max ? `${headOf(value, max)}…` : value;
