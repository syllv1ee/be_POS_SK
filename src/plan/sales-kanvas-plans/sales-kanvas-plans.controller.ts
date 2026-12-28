
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Ip,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { PermissionsGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

import { SalesKanvasPlansService } from './sales-kanvas-plans.service';
import { CreateSalesKanvasPlanDto } from './dto/create-sales-kanvas-plan.dto';
import { UpdateSalesKanvasPlanDto } from './dto/update-sales-kanvas-plan.dto';

@Controller('sales-kanvas-plans')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SalesKanvasPlansController {
  constructor(
    private readonly salesKanvasPlansService: SalesKanvasPlansService,
  ) {}

  @Post()
  @RequirePermission('sales-kanvas-plan:write')
  create(
    @Body() dto: CreateSalesKanvasPlanDto,
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (
      idempotencyKey !== undefined &&
      !/^[\w-]{1,100}$/.test(idempotencyKey)
    ) {
      throw new BadRequestException('Idempotency-Key tidak valid');
    }

    return this.salesKanvasPlansService.create(
      dto,
      user.id,
      ip,
      idempotencyKey,
    );
  }

  @Get()
  @RequirePermission('sales-kanvas-plan:read')
  findAll() {
    return this.salesKanvasPlansService.findAll();
  }

  @Get(':id')
  @RequirePermission('sales-kanvas-plan:read')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.salesKanvasPlansService.findOne(id);
  }

  @Patch(':id')
  @RequirePermission('sales-kanvas-plan:write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSalesKanvasPlanDto,
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
  ) {
    return this.salesKanvasPlansService.update(
      id,
      dto,
      user.id,
      ip,
    );
  }
}
