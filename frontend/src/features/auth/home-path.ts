import { hasPermission, hasRole } from '@/features/auth/permissions';
import { isFeatureEnabled } from '@/infrastructure/config/app-config.schema';
import { appConfig } from '@/infrastructure/config/app.config';
import { filterNavigation, type NavItem } from '@/infrastructure/config/navigation';

/**
 * Where a signed-in person starts: the console's home page when they may open
 * it, otherwise the first page of their menu that their rights open (pages
 * everyone has, such as Approvals or Notifications, do not count), otherwise
 * My profile. Staff without the lending dashboard were sent to it all the same
 * and met "Access denied"; a standard user, who may read only their own record,
 * started on a staff list holding only themselves.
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
  const working: string[] = [];
  const walk = (items: NavItem[]) => {
    for (const item of items) {
      if (item.href) {
        pages.push(item.href);
        if (item.permissions?.length || item.roles?.length) working.push(item.href);
      }
      if (item.children) walk(item.children);
    }
  };
  sections.forEach((s) => walk(s.items));
  if (pages.includes(appConfig.app.homePath)) return appConfig.app.homePath;
  return working[0] ?? '/profile';
}
