/**
 * The address of a request without what changes from one item to the next, so that requests for
 * the same thing count as one. Pure: no DOM, no Svelte.
 */

/**
 * A part of a path that names one item among many: a number, a UUID, a long code, or a number
 * after a letter or two (`p285`), which a version (`v2`) is not.
 */
const ITEM_ID =
  /^(?:\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|(?=.*\d)[\w-]{16,}|(?!v\d{1,2}$)[a-z]{1,3}[-_]?\d+)$/i;

/** `/products/17/photos?size=2` → `/products/{id}/photos`: the address without what changes. */
export function addressOf(url: string): string {
  const [whole = ''] = url.split(/[?#]/);
  return whole
    .split('/')
    .map((part) => (ITEM_ID.test(part) ? '{id}' : part))
    .join('/');
}
