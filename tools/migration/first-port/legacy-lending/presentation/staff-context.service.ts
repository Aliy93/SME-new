import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { USER_REPOSITORY, type UserRepository } from '#modules/users/domain/user.repository.js';
import { lendingRoleName, matrixFromCodes } from '../domain/access/permission-codes.js';
import type { SessionUser } from '../domain/types.js';

const CACHE_MS = 30_000;

interface CachedProfile {
  fullName: string;
  email: string;
  phoneNumber: string;
  providerId: string | null;
  loadedAt: number;
}

/**
 * The staff member as the lending module sees them.
 *
 * AppCore authenticates the caller and hands over a Principal (user, roles,
 * permission codes). The lending guards ask different questions — "may this
 * person update loans?", "which provider are they confined to?" — so this
 * builds the `SessionUser` they read: the permission matrix from the codes,
 * and the provider scope from `lending_staff_scopes`.
 */
@Injectable()
export class StaffContextService {
  private readonly profiles = new Map<string, CachedProfile>();

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly prisma: PrismaService,
  ) {}

  async resolve(principal: Principal): Promise<SessionUser> {
    const profile = await this.profile(principal);
    const role = lendingRoleName(principal.permissions, principal.roles);
    return {
      id: principal.userId,
      fullName: profile.fullName,
      email: profile.email,
      phoneNumber: profile.phoneNumber,
      status: 'ACTIVE',
      role,
      roleId: role,
      permissions: matrixFromCodes(principal.permissions),
      // AppCore's sign-in already forces a pending password change before a session exists.
      passwordChangeRequired: false,
      providerId: profile.providerId,
    };
  }

  /** Forgets a cached provider scope (after it was changed). */
  forget(userId: string): void {
    this.profiles.delete(userId);
  }

  private async profile(principal: Principal): Promise<CachedProfile> {
    const cached = this.profiles.get(principal.userId);
    if (cached && Date.now() - cached.loadedAt < CACHE_MS) return cached;

    const [contacts, scope] = await Promise.all([
      this.users.findContacts([principal.userId]),
      this.prisma.client.lendingStaffScope.findUnique({
        where: { userId: principal.userId },
        select: { providerId: true },
      }),
    ]);
    const contact = contacts[0];
    const profile: CachedProfile = {
      fullName: contact?.fullName ?? principal.username,
      email: contact?.email ?? '',
      phoneNumber: '',
      providerId: scope?.providerId ?? null,
      loadedAt: Date.now(),
    };
    this.profiles.set(principal.userId, profile);
    if (this.profiles.size > 2_000) {
      const oldest = this.profiles.keys().next().value;
      if (oldest) this.profiles.delete(oldest);
    }
    return profile;
  }
}
