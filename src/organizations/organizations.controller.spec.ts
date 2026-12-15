import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

describe('OrganizationsController — GET mine/offers', () => {
  const listOffersForOverview = jest.fn();
  const controller = new OrganizationsController({
    listOffersForOverview,
  } as unknown as OrganizationsService);

  const admin = (organizationId: string | null): JwtPayload => ({
    sub: 'admin-1',
    email: 'admin@example.com',
    role: UserRole.GALLERY_ADMIN,
    organizationId,
  });

  beforeEach(() => listOffersForOverview.mockReset());

  it('is open to GALLERY_ADMIN only', () => {
    const roles = Reflect.getMetadata(
      ROLES_KEY,
      Object.getOwnPropertyDescriptor(
        OrganizationsController.prototype,
        'listMyOffers',
      )!.value as object,
    ) as UserRole[];
    expect(roles).toEqual([UserRole.GALLERY_ADMIN]);
  });

  it("lists the caller's own organization, passing the query through", () => {
    const query = {
      page: 2,
      pageSize: 20,
      status: 'PENDING' as const,
      search: 'x',
    };
    void controller.listMyOffers(admin('org-1'), query);
    expect(listOffersForOverview).toHaveBeenCalledWith('org-1', query);
  });

  it('403s an admin without an organization', () => {
    expect(() =>
      controller.listMyOffers(admin(null), { page: 1, pageSize: 20 }),
    ).toThrow(ForbiddenException);
    expect(listOffersForOverview).not.toHaveBeenCalled();
  });

  // Express matches routes in declaration order: `:id/offers` above
  // `mine/offers` would read "mine" as an id and 403 curators (SUPERADMIN-only).
  it('is declared before the SUPERADMIN :id/offers route', () => {
    const names = Object.getOwnPropertyNames(OrganizationsController.prototype);
    expect(names.indexOf('listMyOffers')).toBeLessThan(
      names.indexOf('listOffers'),
    );
  });
});
