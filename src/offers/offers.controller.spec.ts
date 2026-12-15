import { UserRole } from '@prisma/client';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { OffersController } from './offers.controller';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';

// Product rule (2026-12-15): every role except SUPERADMIN can make offers —
// sellers and gallery admins are buyers too.
describe('OffersController — who may make an offer', () => {
  // Read through the descriptor: only the decorator metadata is inspected,
  // the method is never called unbound.
  const create = Object.getOwnPropertyDescriptor(
    OffersController.prototype,
    'create',
  )!.value as object;

  it('lets VISITOR, SELLER and GALLERY_ADMIN make offers, not SUPERADMIN', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, create) as UserRole[];
    expect([...roles].sort()).toEqual(
      [UserRole.GALLERY_ADMIN, UserRole.SELLER, UserRole.VISITOR].sort(),
    );
    expect(roles).not.toContain(UserRole.SUPERADMIN);
  });

  it('actually enforces the roles with RolesGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, create) as unknown[];
    expect(guards).toContain(RolesGuard);
  });
});
