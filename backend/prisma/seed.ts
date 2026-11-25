/**
 * Development / test seed. Idempotent: safe to run repeatedly.
 *
 *   npm run db:seed
 *
 * Creates the permission catalogue, standard roles and demo users. Each demo
 * user gets a generated password, shown once, when it is created; running the
 * seed again keeps the passwords. SEED_PASSWORD (automated tests) sets one
 * password on every demo user instead. NEVER run against production.
 */
import 'dotenv/config';
import { PrismaMssql } from '@prisma/adapter-mssql';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { generateTemporaryPassword } from '../src/cli/support/passwords.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { UserStatus } from '../src/modules/users/domain/user.entity.js';
import { toMssqlConfig } from '../src/core/infrastructure/prisma/sqlserver-url.js';
import { FieldEncryption } from '../src/core/infrastructure/crypto/field-encryption.js';
import {
  PERMISSION_CATALOGUE,
  SYSTEM_ROLES,
} from '../src/modules/authorization/domain/permission-catalogue.js';
import { REFERENCE_DATA } from './seed-reference-data.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaMssql(toMssqlConfig(process.env.DATABASE_URL!, 5)),
});
const SEED_ACTOR = 'system:seed';

// The catalogue lives in src/ so production can load it too (npm run cli -- permissions:sync).
const PERMISSIONS = PERMISSION_CATALOGUE;
const ROLES = SYSTEM_ROLES;

/** One password for every demo user, existing ones included. Never commit a value. */
const CHOSEN_PASSWORD = process.env.SEED_PASSWORD || null;
/** The TOTP secret (base32) of the MFA demo user, when it is to be a known one. */
const CHOSEN_TOTP_SECRET = process.env.SEED_TOTP_SECRET || null;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newTotpSecret = (): string => [...randomBytes(32)].map((b) => BASE32[b % 32]!).join('');
const newPassword = (): string =>
  generateTemporaryPassword({
    minLength: 16,
    maxLength: 64,
    requireUppercase: true,
    requireLowercase: true,
    requireDigit: true,
    requireSymbol: true,
  });

interface SeedUser {
  username: string;
  email: string;
  fullName: string;
  roles: string[];
  branchCode: string | null;
  status?: UserStatus;
  phoneNumber?: string;
  mfa?: 'TOTP';
  /** Fills the users list; its password is not shown. */
  filler?: boolean;
}

const USERS: SeedUser[] = [
  {
    username: 'admin',
    email: 'admin@nib.et',
    fullName: 'System Administrator',
    roles: ['SUPER_ADMIN'],
    branchCode: 'HQ',
  },
  {
    username: 'useradmin',
    email: 'useradmin@nib.et',
    fullName: 'Selam Tesfaye',
    roles: ['ADMIN'],
    branchCode: 'HQ',
  },
  {
    username: 'manager',
    email: 'manager@nib.et',
    fullName: 'Dawit Bekele',
    roles: ['BRANCH_MANAGER'],
    branchCode: 'ADD01',
  },
  {
    username: 'auditor',
    email: 'auditor@nib.et',
    fullName: 'Hanna Girma',
    roles: ['AUDITOR'],
    branchCode: 'HQ',
  },
  {
    username: 'jdoe',
    email: 'jdoe@nib.et',
    fullName: 'Abebe Kebede',
    roles: ['USER'],
    branchCode: 'ADD01',
    phoneNumber: '+251911000001',
  },
  {
    username: 'mfa.demo',
    email: 'mfa.demo@nib.et',
    fullName: 'Meron Alemu',
    roles: ['ADMIN'],
    branchCode: 'HQ',
    mfa: 'TOTP',
  },
  // Lending staff, one per role in the segregation of duties (lending/domain/access/role-presets.ts).
  {
    username: 'officer',
    email: 'officer@nib.et',
    fullName: 'Hanna Girma',
    roles: ['LOAN_OFFICER'],
    branchCode: 'HQ',
  },
  {
    username: 'credit',
    email: 'credit@nib.et',
    fullName: 'Yonas Kebede',
    roles: ['CREDIT_MANAGER'],
    branchCode: 'HQ',
  },
  {
    username: 'finance',
    email: 'finance@nib.et',
    fullName: 'Liya Mesfin',
    roles: ['FINANCE'],
    branchCode: 'HQ',
  },
  {
    username: 'approver',
    email: 'approver@nib.et',
    fullName: 'Abel Tadesse',
    roles: ['APPROVER'],
    branchCode: 'HQ',
  },
];

const FIRST = [
  'Abel',
  'Bethlehem',
  'Chaltu',
  'Dagmawi',
  'Eden',
  'Fikru',
  'Genet',
  'Habtamu',
  'Kidist',
  'Lemma',
  'Mahlet',
  'Natnael',
  'Rahel',
  'Samuel',
  'Tigist',
  'Yonas',
];

const LAST = [
  'Abera',
  'Bekele',
  'Desta',
  'Getachew',
  'Haile',
  'Kassa',
  'Mekonnen',
  'Negash',
  'Tadesse',
  'Worku',
];
const BRANCHES = ['ADD01', 'ADD02', 'BHD01', 'HAW01', 'MEK01'];
const STATUSES: UserStatus[] = [
  'ACTIVE',
  'ACTIVE',
  'ACTIVE',
  'ACTIVE',
  'LOCKED',
  'DISABLED',
  'PENDING_ACTIVATION',
];

for (let i = 1; i <= 42; i++) {
  const first = FIRST[i % FIRST.length]!;
  const last = LAST[(i * 7) % LAST.length]!;
  USERS.push({
    username: `${first}.${last}${i}`.toLowerCase(),
    email: `${first}.${last}${i}@nib.et`.toLowerCase(),
    fullName: `${first} ${last}`,
    roles: ['USER'],
    branchCode: BRANCHES[i % BRANCHES.length]!,
    status: STATUSES[i % STATUSES.length],
    phoneNumber: `+2519${String(10_000_000 + i * 7919).slice(0, 8)}`,
    filler: true,
  });
}

async function main(): Promise<void> {
  const mfaKey = process.env.MFA_SECRET_ENCRYPTION_KEY;
  if (!mfaKey) throw new Error('MFA_SECRET_ENCRYPTION_KEY is required to seed');
  const fieldEncryption = new FieldEncryption(Buffer.from(mfaKey, 'base64').subarray(0, 32));

  for (const [code, description] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({
      where: { code },
      update: { description },
      create: { code, description, createdBy: SEED_ACTOR, updatedBy: SEED_ACTOR },
    });
  }

  for (const [code, role] of Object.entries(ROLES)) {
    const saved = await prisma.role.upsert({
      where: { code },
      update: { name: role.name, description: role.description },
      create: {
        code,
        name: role.name,
        description: role.description,
        isSystem: true,
        createdBy: SEED_ACTOR,
        updatedBy: SEED_ACTOR,
      },
    });
    const perms = await prisma.permission.findMany({ where: { code: { in: role.permissions } } });
    await prisma.rolePermission.deleteMany({ where: { roleId: saved.id } });
    await prisma.rolePermission.createMany({
      data: perms.map((p) => ({ roleId: saved.id, permissionId: p.id })),
    });
  }

  const hashCache = new Map<string, string>();
  const hash = async (plain: string): Promise<string> => {
    if (!hashCache.has(plain)) {
      hashCache.set(
        plain,
        await argon2.hash(plain, {
          type: argon2.argon2id,
          memoryCost: 19_456,
          timeCost: 2,
          parallelism: 1,
        }),
      );
    }
    return hashCache.get(plain)!;
  };

  const existing = new Set(
    (
      await prisma.user.findMany({
        where: { username: { in: USERS.map((u) => u.username) } },
        select: { username: true },
      })
    ).map((u) => u.username),
  );
  const fillerPassword = newPassword();
  /** What was generated for the users created by this run. */
  const shown: Array<{ username: string; password: string; totpSecret?: string }> = [];

  for (const u of USERS) {
    const isNew = !existing.has(u.username);
    const password = CHOSEN_PASSWORD ?? (u.filler ? fillerPassword : newPassword());
    const totpSecret =
      u.mfa === 'TOTP' && (isNew || CHOSEN_TOTP_SECRET) ? (CHOSEN_TOTP_SECRET ?? newTotpSecret()) : null;
    if (isNew && !u.filler) {
      shown.push({ username: u.username, password, ...(totpSecret ? { totpSecret } : {}) });
    }
    const credentials = {
      ...(isNew || CHOSEN_PASSWORD
        ? { passwordHash: await hash(password), passwordChangedAt: new Date(), passwordMustChange: false }
        : {}),
      ...(totpSecret ? { mfaSecret: fieldEncryption.encrypt(totpSecret) } : {}),
    };
    const data = {
      email: u.email,
      fullName: u.fullName,
      phoneNumber: u.phoneNumber ?? null,
      branchCode: u.branchCode,
      status: u.status ?? 'ACTIVE',
      mfaEnabled: u.mfa === 'TOTP',
      mfaMethod: u.mfa ?? null,
      ...credentials,
    };
    const user = await prisma.user.upsert({
      where: { username: u.username },
      update: data,
      create: {
        ...data,
        username: u.username,
        createdBy: SEED_ACTOR,
        updatedBy: SEED_ACTOR,
      },
    });
    const roles = await prisma.role.findMany({ where: { code: { in: u.roles } } });
    await prisma.userRole.deleteMany({ where: { userId: user.id } });
    await prisma.userRole.createMany({
      data: roles.map((r) => ({ userId: user.id, roleId: r.id, assignedBy: SEED_ACTOR })),
    });
  }

  const lists = await seedReferenceData();
  const messages = await seedWelcomeNotifications();

  console.log(
    `Seeded ${Object.keys(PERMISSIONS).length} permissions, ${Object.keys(ROLES).length} roles, ${USERS.length} users, ${lists} reference lists, ${messages} notifications.`,
  );
  console.log('Maker–checker demo: changes by admin are approved by useradmin (and vice versa).');
  if (CHOSEN_PASSWORD) {
    console.log('Every demo user signs in with SEED_PASSWORD.');
  } else if (shown.length) {
    console.log('\nDemo sign-ins, shown only now:');
    for (const s of shown) {
      console.log(`  ${s.username.padEnd(12)} ${s.password}${s.totpSecret ? `   TOTP secret ${s.totpSecret}` : ''}`);
    }
  }
  if (!CHOSEN_PASSWORD && existing.size) {
    console.log(
      '\nUsers that were already there keep their passwords (npm run cli -- users:reset-password <username> sets a new one).',
    );
  }
}

async function seedReferenceData(): Promise<number> {
  for (const list of REFERENCE_DATA) {
    // JSON text column (SQL Server has no JSON type).
    const attributes = JSON.stringify(list.attributes);
    const type = await prisma.referenceDataType.upsert({
      where: { code: list.code },
      update: {
        name: list.name,
        description: list.description,
        attributes,
        parentTypeCode: list.parentTypeCode ?? null,
        isSystem: list.isSystem,
      },
      create: {
        code: list.code,
        name: list.name,
        description: list.description,
        attributes,
        parentTypeCode: list.parentTypeCode ?? null,
        isSystem: list.isSystem,
        createdBy: SEED_ACTOR,
        updatedBy: SEED_ACTOR,
      },
    });
    let order = 0;
    for (const item of list.items) {
      order += 10;
      const data = {
        label: item.label,
        labels: JSON.stringify(item.am ? { am: item.am } : {}),
        parentCode: item.parent ?? null,
        attributes: JSON.stringify(item.attributes ?? {}),
        sortOrder: order,
        active: item.active ?? true,
      };
      await prisma.referenceDataItem.upsert({
        where: { typeId_code: { typeId: type.id, code: item.code } },
        update: data,
        create: {
          ...data,
          typeId: type.id,
          code: item.code,
          createdBy: SEED_ACTOR,
          updatedBy: SEED_ACTOR,
        },
      });
    }
  }
  return REFERENCE_DATA.length;
}

/** A few inbox messages so the notification centre is not empty on first sign-in (once per user). */
async function seedWelcomeNotifications(): Promise<number> {
  const users = await prisma.user.findMany({
    where: { username: { in: ['admin', 'useradmin', 'auditor', 'manager'] } },
    select: { id: true, fullName: true, _count: { select: { notifications: true } } },
  });
  let created = 0;
  const hour = 3_600_000;
  for (const user of users) {
    if (user._count.notifications > 0) continue;
    const messages = [
      {
        category: 'ANNOUNCEMENT',
        severity: 'INFO' as const,
        template: 'announcement',
        title: 'Welcome to NIB AppCore',
        body: `Hello ${user.fullName}, this workspace now includes maker–checker approvals, a notification centre, reference data management and a security & compliance console.`,
        link: '/dashboard',
        senderName: 'Digital Banking Team',
        createdAt: new Date(Date.now() - 26 * hour),
      },
      {
        category: 'SYSTEM',
        severity: 'INFO' as const,
        template: 'announcement',
        title: 'Scheduled maintenance this Saturday 22:00–23:00',
        body: 'Core banking integration will be read-only during the maintenance window. No action is needed.',
        link: null,
        senderName: 'IT Operations',
        createdAt: new Date(Date.now() - 5 * hour),
      },
      {
        category: 'SECURITY',
        severity: 'WARNING' as const,
        template: 'announcement',
        title: 'Protect your account with two-step verification',
        body: 'Add an authenticator app under My profile → Security. It takes less than a minute.',
        link: '/profile?tab=security',
        senderName: 'Security Center',
        createdAt: new Date(Date.now() - 2 * hour),
      },
    ];
    await prisma.notification.createMany({
      data: messages.map((m) => ({ ...m, recipientId: user.id })),
    });
    created += messages.length;
  }
  return created;
}

try {
  await main();
} catch (error: unknown) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
