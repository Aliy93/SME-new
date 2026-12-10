import { Injectable } from '@nestjs/common';
import type {
  AccountPlacement,
  PrincipalAttributeContributor,
  PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';

/** In-process registry of attribute contributors (see the port). */
@Injectable()
export class PrincipalAttributeRegistry implements PrincipalAttributes {
  private readonly contributors: PrincipalAttributeContributor[] = [];

  register(contributor: PrincipalAttributeContributor): void {
    const taken = new Set(this.contributors.flatMap((c) => c.keys));
    const clash = contributor.keys.find((k) => taken.has(k) || k === 'branchCode');
    if (clash) throw new Error(`Principal attribute "${clash}" is already contributed`);
    this.contributors.push(contributor);
  }

  async resolve(userId: string): Promise<Record<string, string | null>> {
    const parts = await Promise.all(
      this.contributors.map(async (c) => {
        const values = await c.resolve(userId);
        return Object.fromEntries(c.keys.map((k) => [k, values[k] ?? null]));
      }),
    );
    return Object.assign({}, ...parts) as Record<string, string | null>;
  }

  async placed(placement: AccountPlacement): Promise<void> {
    // One after the other: they write in the same transaction.
    for (const contributor of this.contributors) await contributor.placed?.(placement);
  }

  scopingKeys(): string[] {
    return this.contributors.flatMap((c) => [...(c.scoping ?? [])]);
  }

  withheld(attributes: Record<string, string | null>, permission: string): boolean {
    return this.contributors.some(
      (c) => c.withholds?.includes(permission) && c.scoping?.some((key) => attributes[key]),
    );
  }

  narrowedScope(attributes: Record<string, string | null>, permission: string): string | null {
    const narrowing = this.contributors.find(
      (c) => c.narrows?.permissions.includes(permission) && attributes[c.narrows.key],
    );
    return narrowing?.narrows?.scope ?? null;
  }
}
