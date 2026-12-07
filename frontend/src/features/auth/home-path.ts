import { hasPermission, hasRole } from '@/features/auth/permissions';
import { isFeatureEnabled } from '@/infrastructure/config/app-config.schema';
import { appConfig } from '@/infrastructure/config/app.config';
import { filterNavigation, type NavItem } from '@/infrastructure/config/navigation';

/**
 * Where a signed-in person starts: the console's home page when they may open
 * it, otherwise the first page of their own menu. Staff without the lending
 * dashboard (an administrator of users, a branch manager) were sent to it all
 * the same and met "Access denied" straight after signing in.
 */
export function homePathFor(user: {
  permissions: readonly string[];
  roles?: readonly string[];
}): string {
  const sections = filterNavigation(appConfig.navigation, {
    can: (p) => hasPermission(user.permissions, p),
    hasRole: (r) => hasRole(user.roles, r),
    isFeatureEnabled: (f) => isFeatureEnabled(appConfig, f),
  });
  const pages: string[] = [];
  const walk = (items: NavItem[]) => {
    for (const item of items) {
      if (item.href) pages.push(item.href);
      if (item.children) walk(item.children);
    }
  };
  sections.forEach((s) => walk(s.items));
  return pages.includes(appConfig.app.homePath) ? appConfig.app.homePath : (pages[0] ?? '/profile');
}
