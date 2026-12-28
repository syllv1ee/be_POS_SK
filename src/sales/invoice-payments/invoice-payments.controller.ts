
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';

import { InvoicePaymentsService } from './invoice-payments.service';
import { CreateInvoicePaymentDto } from './dto/create-invoice-payment.dto';

@Controller('sales/invoice-payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class InvoicePaymentsController {
  constructor(
    private readonly invoicePaymentsService: InvoicePaymentsService,
  ) {}

  @Post()
  @RequirePermission('invoice-payment:write')
  create(@Body() dto: CreateInvoicePaymentDto) {
    return this.invoicePaymentsService.create(dto);
  }

  @Get()
  @RequirePermission('receivable:read')
  findAll(@Query('invoice_outlet_id') invoiceId?: string) {
    let parsedInvoiceId: number | undefined;

    if (invoiceId !== undefined) {
      parsedInvoiceId = Number(invoiceId);

      if (
        !Number.isInteger(parsedInvoiceId) ||
        parsedInvoiceId <= 0
      ) {
        throw new BadRequestException(
          'invoice_outlet_id harus berupa angka positif',
        );
      }
    }

    return this.invoicePaymentsService.findAll(parsedInvoiceId);
  }

  @Get(':id')
  @RequirePermission('receivable:read')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.invoicePaymentsService.findOne(id);
  }

  @Delete(':id')
  @RequirePermission('invoice-payment:write')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.invoicePaymentsService.remove(id);
  }
}
