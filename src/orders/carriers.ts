// Shipping carriers the artist/gallery can pick when shipping an order.
// Allow-listed here (app layer), not as a Prisma enum — adding a carrier never
// needs a migration (same as common/currencies.ts). vea-frontend fetches this
// list from GET /orders/carriers, so there's no hand-synced mirror.
//
// `trackingUrl`: where the buyer can follow the parcel, `{n}` = tracking
// number. Only set where the public tracking page takes the number in its URL;
// otherwise null and the buyer copies the number into the carrier's site.
// Check each link with a real tracking number before relying on it — carriers
// change these pages without notice.
export interface Carrier {
  code: string;
  name: string;
  trackingUrl: string | null;
}

export const CARRIERS: readonly Carrier[] = [
  {
    code: 'YURTICI',
    name: 'Yurtiçi Kargo',
    trackingUrl:
      'https://www.yurticikargo.com/tr/online-servisler/gonderi-sorgula?code={n}',
  },
  {
    code: 'ARAS',
    name: 'Aras Kargo',
    trackingUrl: 'https://kargotakip.araskargo.com.tr/mainpage.aspx?code={n}',
  },
  { code: 'MNG', name: 'MNG Kargo', trackingUrl: null },
  {
    code: 'PTT',
    name: 'PTT Kargo',
    trackingUrl: 'https://gonderitakip.ptt.gov.tr/Track/Verify?q={n}',
  },
  {
    code: 'SURAT',
    name: 'Sürat Kargo',
    trackingUrl: 'https://suratkargo.com.tr/KargoTakip/?kargotakipno={n}',
  },
  { code: 'HEPSIJET', name: 'HepsiJET', trackingUrl: null },
  {
    code: 'UPS',
    name: 'UPS',
    trackingUrl: 'https://www.ups.com/track?tracknum={n}',
  },
  {
    code: 'DHL',
    name: 'DHL Express',
    trackingUrl: 'https://www.dhl.com/tr-tr/home/tracking.html?tracking-id={n}',
  },
  {
    code: 'FEDEX',
    name: 'FedEx',
    trackingUrl: 'https://www.fedex.com/fedextrack/?trknbr={n}',
  },
  // Hand delivery, a courier, an art shipper… — no tracking link.
  { code: 'OTHER', name: 'Diğer', trackingUrl: null },
];

export const CARRIER_CODES = CARRIERS.map((c) => c.code);

export function findCarrier(code: string): Carrier | undefined {
  return CARRIERS.find((c) => c.code === code);
}

/** The buyer's tracking link, or null when the carrier has none. */
export function trackingUrl(
  code: string,
  trackingNumber: string,
): string | null {
  const template = findCarrier(code)?.trackingUrl;
  return template
    ? template.replace('{n}', encodeURIComponent(trackingNumber))
    : null;
}
