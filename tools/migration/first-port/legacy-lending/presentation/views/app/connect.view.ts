import { getSettings } from '#modules/lending/application/settings.js';
import { isTestLoginEnabled } from '#modules/lending/infrastructure/dev-switches.js';

/**
 * Data for connect/page.tsx. The super-app token the web view sends with the
 * page request is read by the page itself (it reaches the Next server, not
 * this backend); this view only says how to present the screen.
 */
export async function load() {
  const settings = await getSettings().catch(() => null);
  const brand = String(settings?.['platform.name'] || 'SME Lending');
  const logo = String(settings?.['platform.logo'] || '') || null;
  const testEnabled = isTestLoginEnabled();
  return { brand, logo, testEnabled };
}
