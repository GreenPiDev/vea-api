import { ValidateBy, type ValidationOptions } from 'class-validator';
import { isValidIban } from './iban';

/** class-validator: a well-formed IBAN with valid check digits (spaces allowed). */
export function IsIban(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isIban',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && isValidIban(value),
        defaultMessage: () => '$property must be a valid IBAN',
      },
    },
    options,
  );
}
