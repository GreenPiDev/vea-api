import { NormalizedEmail } from '../../common/validation/contact-fields';

export class AddOrgAdminDto {
  @NormalizedEmail()
  email: string;
}
