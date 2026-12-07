
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { InvoicesService } from './invoices.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';

@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Post()
  create(
    @Body() dto: CreateInvoiceDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (
      idempotencyKey !== undefined &&
      !/^[\w-]{1,100}$/.test(idempotencyKey)
    ) {
      throw new BadRequestException('Idempotency-Key tidak valid');
    }

    return this.invoicesService.create(dto, idempotencyKey);
  }

  @Get()
  findAll(
    @Query('outlet_id', new ParseIntPipe({ optional: true })) outletId?: number,
    @Query('sales_kanvas_plan_id', new ParseIntPipe({ optional: true }))
    planId?: number,
  ) {
    return this.invoicesService.findAll(outletId, planId);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.invoicesService.findOne(id);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.invoicesService.remove(id);
  }
}
