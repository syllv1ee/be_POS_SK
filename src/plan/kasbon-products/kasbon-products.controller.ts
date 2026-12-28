
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permission.guard';
import { Authenticated } from '../../common/decorators/authenticated.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';

import { KasbonProductsService } from './kasbon-products.service';
import { DecideKasbonProductDto } from './dto/decide-kasbon-product.dto';

@Controller('plan/kasbon-products')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class KasbonProductsController {
  constructor(
    private readonly kasbonProductsService: KasbonProductsService,
  ) {}

  @Get()
  @Authenticated()
  findAll(
    @Query('sales_kanvas_plan_id', new ParseIntPipe({ optional: true }))
    planId?: number,
  ) {
    return this.kasbonProductsService.findAll(planId);
  }

  @Get(':id')
  @Authenticated()
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.kasbonProductsService.findOne(id);
  }

  @Post(':id/decide')
  @RequirePermission('kasbon-product:approve')
  decide(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DecideKasbonProductDto,
  ) {
    return this.kasbonProductsService.decide(id, dto);
  }
}
