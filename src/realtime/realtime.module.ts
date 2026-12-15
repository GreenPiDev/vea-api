import { Module } from '@nestjs/common';
import { ExhibitionGateway } from './exhibition.gateway';

@Module({
  providers: [ExhibitionGateway],
  // Exported so other modules (OffersModule: live "sold" broadcast) push to
  // exhibition rooms through the gateway instead of touching Socket.IO.
  exports: [ExhibitionGateway],
})
export class RealtimeModule {}
