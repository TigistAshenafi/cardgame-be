import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EncryptionService } from './encryption.service';
import { SanitizationService } from './sanitization.service';
import { IsSafeInputConstraint } from './decorators/safe-input.decorator';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    EncryptionService,
    SanitizationService,
    IsSafeInputConstraint,
  ],
  exports: [
    EncryptionService,
    SanitizationService,
    IsSafeInputConstraint,
  ],
})
export class CommonModule {}