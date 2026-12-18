import { NormalizedEmail } from '../../common/validation/contact-fields';

export class RequestCodeDto {
  @NormalizedEmail()
  email: string;
}
