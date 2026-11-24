import {
  CATEGORY_LABELS,
  SETTING_CATEGORIES,
  SETTING_DEFINITIONS,
} from '#modules/lending/application/settings.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { activeDevSwitches } from '#modules/lending/infrastructure/dev-switches.js';

/** Data for admin/settings/page.tsx (the server component's data loading). */
export async function load() {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const values = await getSettings(true);
  const canUpdate = hasPermission(user, 'settings', 'update') && !user.providerId;
  const dev = activeDevSwitches();
  const definitions = SETTING_DEFINITIONS;
  const categories = SETTING_CATEGORIES;
  const categoryLabels = CATEGORY_LABELS;
  return { canUpdate, categories, categoryLabels, definitions, dev, values };
}
