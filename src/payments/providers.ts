// Transaction.provider values. Card payments go through iyzico
// (PAYMENT_PROVIDER in payment.service.ts); a bank transfer to the gallery's
// IBAN is confirmed by hand in the panel (src/checkout/).
export const BANK_TRANSFER_PROVIDER = 'bank_transfer';
