import { Module } from '@nestjs/common';
import { CanonicalValuesService } from './canonical-values.service';

/**
 * Módulo independiente para los valores canónicos. Vivir aquí (y no dentro de
 * CatalogModule) evita el ciclo CatalogModule ↔ ChangeRequestsModule.
 */
@Module({
  providers: [CanonicalValuesService],
  exports: [CanonicalValuesService],
})
export class CanonicalValuesModule {}
