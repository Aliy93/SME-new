import { apiFetch } from '@/infrastructure/api/api-fetch';
import type { ColorMode } from '@/shared/theme/color-mode';

/** Display choices the server renders with. */
export interface DisplayPreferences {
  colorMode?: ColorMode;
  sidebarCollapsed?: boolean;
}

/**
 * Keeps display choices for the next server render. The BFF stores them in
 * httpOnly cookies (POST /api/ui-preferences); page scripts never write
 * cookies. The page has already applied the choice, so a failure only means
 * the next visit renders the previous one.
 */
export function saveDisplayPreferences(prefs: DisplayPreferences): void {
  apiFetch('/api/ui-preferences', { method: 'POST', body: prefs }).catch(() => undefined);
}
