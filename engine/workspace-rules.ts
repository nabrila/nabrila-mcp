/**
 * Pure rules for accounts and workspaces. The database enforces the same rules
 * (supabase/migrations/0019_workspaces.sql); these let the UI answer before a round trip.
 */

import { visibleText } from './safe-text';

export type Plan = 'free' | 'pro' | 'team';
export type MemberRole = 'owner' | 'admin' | 'member';

/**
 * Same numbers as `private.plan_limits` in the database (D23). Pro grows one person's usage;
 * Team adds people. `apps: null` means no app cap.
 */
export const PLAN_LIMITS: Record<
  Plan,
  { apps: number | null; seats: number; monthlyReports: number }
> = {
  free: { apps: 1, seats: 1, monthlyReports: 50 },
  pro: { apps: 3, seats: 1, monthlyReports: 500 },
  team: { apps: null, seats: 10, monthlyReports: 3000 },
};

/** Paid plans keep the report key on the server, so the inbox can open reports (D10). */
export const keepsKey = (plan: Plan): boolean => plan !== 'free';

/** Only Team has members, roles and invitations. */
export const hasMembers = (plan: Plan): boolean => plan === 'team';

/** Slugs that would clash with routes; mirrored in `public.create_workspace`. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'app',
  'api',
  'new',
  'login',
  'logout',
  'settings',
  'admin',
  'nabrila',
  'welcome',
  // `/app/demo`: the example workspace anyone may open without an account (D51, 0051).
  'demo',
  'billing',
  'invite',
  // `/app/account`: the personal settings any signed-in person reaches (#18, #23).
  'account',
]);

export const NAME_MAX = 60;
const SLUG_RX = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** A URL-safe slug from a name: "Mi Tienda Ñandú" becomes "mi-tienda-nandu". */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export type NameError = 'empty' | 'too_long' | 'characters';
export type SlugError = 'format' | 'reserved';

/**
 * Line breaks and tabs (a name is one line), and ZWNJ and ZWJ, which the viewer keeps for emoji
 * but a name never allowed.
 */
const NAME_ONLY_CHARS = /[\p{Cc}\u200c\u200d]/u;

/**
 * Control and invisible/bidi characters, which would let a name fake another one in a list:
 * the same list the viewer removes (`safe-text.ts`) and `private.is_clean_text` refuses (AUD-11).
 */
function hasUnsafeChars(name: string): boolean {
  return NAME_ONLY_CHARS.test(name) || visibleText(name) !== name;
}

/** Rules for the names people see: workspaces and apps. */
export function nameError(name: string): NameError | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > NAME_MAX) return 'too_long';
  if (hasUnsafeChars(trimmed)) return 'characters';
  return null;
}

export function workspaceSlugError(slug: string): SlugError | null {
  if (!SLUG_RX.test(slug) || slug.includes('--')) return 'format';
  if (RESERVED_SLUGS.has(slug)) return 'reserved';
  return null;
}

/** Roles that can manage apps, members and settings. */
export function canManage(role: MemberRole): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * Where to send someone after signing in. Only same-site paths are accepted, so a crafted
 * `next` cannot bounce the session to another site.
 */
export function safeNextPath(raw: string | null | undefined, fallback: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback;
  if ([...raw].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)) {
    return fallback;
  }
  // `/es//host` is redirected to `//host` on the way in (CL-01): no `//` in the path part.
  const path = raw.split(/[?#]/, 1)[0];
  if (path.includes('//')) return fallback;
  // The auth API with or without a language prefix: `/es/api/auth/logout` reaches it too.
  if (/^(?:\/(?:es|en|pt))?\/api\/auth(?:\/|$)/i.test(path)) return fallback;
  return raw;
}

/** An address an invitation can go to: the database applies the same shape (0019). */
export function isInviteEmail(email: string): boolean {
  return email.length >= 3 && email.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * What the Members page puts where the invite form goes: the form for an admin of a team plan
 * with a free seat, the full-seats note, a short line for a member who cannot invite, or nothing
 * (a plan without teammates shows its upsell instead).
 */
export function inviteArea(input: {
  team: boolean;
  role: MemberRole;
  used: number;
  seats: number;
  invited: boolean;
}): 'form' | 'full' | 'admins_only' | 'none' {
  if (!input.team) return 'none';
  if (!canManage(input.role)) return 'admins_only';
  return input.used >= input.seats && !input.invited ? 'full' : 'form';
}
