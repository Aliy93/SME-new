import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { USER_REPOSITORY, type UserRepository } from '#modules/users/domain/user.repository.js';

const CACHE_MS = 60_000;

/**
 * Staff full names, for the records that name who decided something (a
 * reviewed document, a decided application). The access token carries the
 * username; the name comes from AppCore's users, cached briefly.
 */
@Injectable()
export class StaffNames {
  private readonly cache = new Map<string, { name: string; at: number }>();

  constructor(@Inject(USER_REPOSITORY) private readonly users: UserRepository) {}

  async of(principal: Principal): Promise<string> {
    const cached = this.cache.get(principal.userId);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.name;
    const [contact] = await this.users.findContacts([principal.userId]);
    const name = contact?.fullName?.trim() || principal.username;
    this.cache.set(principal.userId, { name, at: Date.now() });
    if (this.cache.size > 2_000) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    return name;
  }
}
