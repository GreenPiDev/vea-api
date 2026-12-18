import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Organization, User, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type AccountView = User & {
  organization: Organization | null;
  hasPassword: boolean;
  /** Assigned by us — the panel asks for a new one. */
  passwordTemporary: boolean;
};

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The signed-in user as the web app sees them: /auth/me and every sign-in
   * response, so there's no second round-trip. Includes `organization` (not
   * just its id) — the frontend shows the org's name.
   */
  async findAccount(id: string): Promise<AccountView | null> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        organization: true,
        credential: { select: { temporary: true } },
      },
    });
    if (!user) return null;
    const { credential, ...account } = user;
    return {
      ...account,
      hasPassword: credential !== null,
      passwordTemporary: credential?.temporary ?? false,
    };
  }

  // Promotes (or re-promotes) a user to ADMIN within a given Organization.
  // Upsert by email — a SUPERADMIN can add someone who has never signed in;
  // they pick up the role/org when they register, or sign in with an e-mail
  // code and then set a password. Reassigning an
  // existing ADMIN to a different org is allowed (superadmin-trusted action).
  setAdminForOrganization(email: string, organizationId: string) {
    return this.prisma.user.upsert({
      where: { email },
      update: { role: UserRole.GALLERY_ADMIN, organizationId },
      create: { email, role: UserRole.GALLERY_ADMIN, organizationId },
    });
  }

  // Same shape as setAdminForOrganization — a curator invites an artist
  // into their own org's roster this way; self-serve "become an artist"
  // no longer exists (see ArtistProfilesController's ARTIST role guard).
  setArtistForOrganization(email: string, organizationId: string) {
    return this.prisma.user.upsert({
      where: { email },
      update: { role: UserRole.SELLER, organizationId },
      create: { email, role: UserRole.SELLER, organizationId },
    });
  }

  async removeFromOrganization(userId: string, organizationId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.organizationId !== organizationId) {
      throw new ConflictException('User does not belong to this organization');
    }
    return this.prisma.user.update({
      where: { id: userId },
      data: { role: UserRole.VISITOR, organizationId: null },
    });
  }
}
