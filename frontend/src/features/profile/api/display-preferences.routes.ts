import { cookies } from 'next/headers';
import { z } from 'zod';
import { parseWith, publicApiRoute, readJson } from '@/features/auth/api/api-route';
import { SIDEBAR_COOKIE } from '@/shared/layouts/constants';
import { COLOR_MODE_COOKIE, COLOR_MODES } from '@/shared/theme/color-mode';

const body = z.strictObject({
  colorMode: z.enum(COLOR_MODES).optional(),
  sidebarCollapsed: z.boolean().optional(),
});

const ONE_YEAR = 60 * 60 * 24 * 365;

/** Like every cookie the app sets: out of the page's scripts' reach, HTTPS-only in production. */
const cookieOptions = () => ({
  path: '/',
  maxAge: ONE_YEAR,
  sameSite: 'lax' as const,
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
});

/**
 * POST /api/ui-preferences — remembers display choices the server renders
 * with (colour mode, collapsed sidebar), on any page, signed in or not. The
 * browser applies a choice at once; this only keeps it for the next render.
 */
export const saveDisplayPreferences = publicApiRoute<z.infer<typeof body>>(async ({ req }) => {
  const prefs = await readJson(req, parseWith(body));
  const jar = await cookies();
  if (prefs.colorMode) jar.set(COLOR_MODE_COOKIE, prefs.colorMode, cookieOptions());
  if (prefs.sidebarCollapsed !== undefined) {
    jar.set(SIDEBAR_COOKIE, prefs.sidebarCollapsed ? '1' : '0', cookieOptions());
  }
  return { data: prefs };
});
