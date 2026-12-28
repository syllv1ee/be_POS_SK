import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permission.guard';
import { Authenticated } from '../../common/decorators/authenticated.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';

import { ProductPricesService } from './product-prices.service';
import { CreateProductPriceDto } from './dto/create-product-price.dto';
import { UpdateProductPriceDto } from './dto/update-product-price.dto';

@Controller('product-prices')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Authenticated()
export class ProductPricesController {
  constructor(private readonly productPricesService: ProductPricesService) {}

  @Post()
  @RequirePermission('product-price:write')
  create(@Body() dto: CreateProductPriceDto) {
    return this.productPricesService.create(dto);
  }

  @Get()
  findAll(
    @Query('product_id', new ParseIntPipe({ optional: true }))
    productId?: number,
    @Query('price_type_id', new ParseIntPipe({ optional: true }))
    priceTypeId?: number,
  ) {
    return this.productPricesService.findAll(productId, priceTypeId);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.productPricesService.findOne(id);
  }

  @Patch(':id')
  @RequirePermission('product-price:write')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductPriceDto,
  ) {
    return this.productPricesService.update(id, dto);
  }

  @Delete(':id')
  @RequirePermission('product-price:write')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.productPricesService.remove(id);
  }
}