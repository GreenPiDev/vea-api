import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { R2Module } from '../common/r2/r2.module';
import { ImageModule } from '../common/image/image.module';

@Module({
  imports: [R2Module, ImageModule],
  controllers: [FilesController],
})
export class FilesModule {}
