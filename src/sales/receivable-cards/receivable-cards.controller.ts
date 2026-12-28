
import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';

import { ReceivableCardsService } from './receivable-cards.service';

@Controller('receivable-cards')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ReceivableCardsController {
  constructor(
    private readonly receivableCardsService: ReceivableCardsService,
  ) {}

  // Daftar seluruh invoice TOP yang masih memiliki sisa piutang.
  @Get('outstanding')
  @RequirePermission('receivable:read')
  outstandingAll() {
    return this.receivableCardsService.outstandingAll();
  }

  // Riwayat piutang satu outlet.
  @Get('outlet/:outletId')
  @RequirePermission('receivable:read')
  findByOutlet(@Param('outletId', ParseIntPipe) outletId: number) {
    return this.receivableCardsService.findByOutlet(outletId);
  }

  // Piutang berjalan per invoice milik satu outlet.
  @Get('outlet/:outletId/outstanding')
  @RequirePermission('receivable:read')
  outstanding(@Param('outletId', ParseIntPipe) outletId: number) {
    return this.receivableCardsService.outstanding(outletId);
  }
}
