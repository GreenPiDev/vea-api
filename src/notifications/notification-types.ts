// Single source of truth for Notification.type strings. Services import from
// here instead of keeping private string constants, so the contract test
// (notification-types.contract.spec.ts) covers every type in one place.
//
// These values are a cross-repo contract: vea-frontend matches on them
// (src/lib/socket/useRealtimeQuerySync.ts picks which lists to refetch,
// src/components/notifications/NotificationBell.tsx picks the message) and
// vea-app-react-native will too. Renaming or adding one here means updating
// those clients in the same change — separate repos, no shared package.
export const NOTIFICATION_TYPES = {
  OfferCreated: 'OFFER_CREATED',
  OfferUpdated: 'OFFER_UPDATED',
  OfferDecision: 'OFFER_DECISION',
  OfferCancelled: 'OFFER_CANCELLED',
  ArtworkRemovalRequested: 'ARTWORK_REMOVAL_REQUESTED',
  ArtworkRemovalDecided: 'ARTWORK_REMOVAL_DECIDED',
  ArtworkFavorited: 'ARTWORK_FAVORITED',
  // Direct purchase ("Hemen Al") confirmed: the buyer gets PURCHASE_COMPLETED,
  // the artist and the org's admins ARTWORK_PURCHASED (no buyer identity).
  PurchaseCompleted: 'PURCHASE_COMPLETED',
  ArtworkPurchased: 'ARTWORK_PURCHASED',
  // Orders (src/orders/): buyer + artist + org admins (not the one who
  // entered it) — shipped (or tracking corrected); buyer — refunded; artist + org admins — delivered
  // (payload.auto: confirmed by the sweep).
  OrderShipped: 'ORDER_SHIPPED',
  OrderDelivered: 'ORDER_DELIVERED',
  OrderRefunded: 'ORDER_REFUNDED',
  // Bank transfer (src/checkout/): org admins — a buyer chose it, check the
  // account for payload.reference; buyer + org admins — the reservation ended
  // without the money (payload.reason: 'expired' | 'buyer' | 'gallery').
  TransferAwaited: 'TRANSFER_AWAITED',
  TransferCancelled: 'TRANSFER_CANCELLED',
  // Artist — the gallery sent their share of a completed sale (src/orders/).
  ArtistPaid: 'ARTIST_PAID',
  // Artwork questions (src/questions/): artist + org admins — a new question;
  // the asker — it was answered (first answer only, not corrections).
  QuestionAsked: 'QUESTION_ASKED',
  QuestionAnswered: 'QUESTION_ANSWERED',
} as const;

export type NotificationType =
  (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];
