// Single source of truth for Socket.IO event names — every gateway must
// import from here instead of using string literals, so an event is never
// renamed on one side (emit) without the other (listener) noticing at
// compile time. vea-frontend/src/lib/socket/socketEvents.ts mirrors this
// file; the two must be kept in sync manually (separate repos, no shared
// package yet — see vea-api/CLAUDE.md).
export const SOCKET_EVENTS = {
  // Client -> Server
  ExhibitionJoin: 'exhibition:join',
  ExhibitionLeave: 'exhibition:leave',
  // Client -> Server — "watch" a live visitor count without being counted
  // as a visitor yourself (e.g. the exhibition selector screen showing a
  // live badge per card). See ExhibitionGateway's watcher room.
  ExhibitionWatch: 'exhibition:watch',
  ExhibitionUnwatch: 'exhibition:unwatch',
  // Server -> Client
  ExhibitionVisitorCount: 'exhibition:visitorCount',
  ExhibitionError: 'exhibition:error',
  // Server -> Client — an artwork hanging in this exhibition was just sold
  // (artist-approved offer or real SOLD), sent to its visitor room so open
  // scenes show the red dot / hide the offer form without a reload.
  // Payload: { exhibitionId, artworkId }.
  ExhibitionArtworkSold: 'exhibition:artworkSold',
  // Server -> Client — pushed to a specific authenticated user's
  // `user:<id>` room (see NotificationsGateway), not an exhibition room.
  NotificationCreated: 'notification:created',
} as const;

export type SocketEventName =
  (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];
