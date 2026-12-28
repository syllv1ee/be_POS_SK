
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateInvoicePaymentDto,
  createInvoicePaymentSchema,
} from './dto/create-invoice-payment.dto';

const SERIALIZABLE = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
};

@Injectable()
export class InvoicePaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateInvoicePaymentDto) {
    try {
      const input = createInvoicePaymentSchema.parse(dto);

      return await this.prisma.$transaction(async (tx) => {
        const invoice = await tx.invoiceOutlet.findUnique({
          where: { id: input.invoice_outlet_id },
        });

        if (!invoice) {
          throw new NotFoundException(
            `Invoice ${input.invoice_outlet_id} tidak ditemukan`,
          );
        }

        if (invoice.payment_type !== 'TOP') {
          throw new BadRequestException(
            'Pembayaran pelunasan hanya dapat dilakukan untuk invoice TOP',
          );
        }

        const paid = await tx.invoicePayment.aggregate({
          where: { invoice_outlet_id: invoice.id },
          _sum: { amount: true },
        });

        const totalPaid = paid._sum.amount ?? new Prisma.Decimal(0);
        const remaining = invoice.total.minus(totalPaid);
        const amount = new Prisma.Decimal(input.amount);

        if (amount.lte(0)) {
          throw new BadRequestException(
            'Jumlah pembayaran harus lebih dari 0',
          );
        }

        if (remaining.lte(0)) {
          throw new BadRequestException(
            'Invoice ini sudah lunas',
          );
        }

        if (amount.gt(remaining)) {
          throw new BadRequestException(
            `Pembayaran melebihi sisa piutang. Sisa piutang: ${remaining.toString()}`,
          );
        }

        const payment = await tx.invoicePayment.create({
          data: {
            invoice_outlet_id: invoice.id,
            date: input.date,
            amount,
          },
        });

        const newRemaining = remaining.minus(amount);

        await tx.outletReceivableCard.create({
          data: {
            outlet_id: invoice.outlet_id,
            invoice_outlet_id: invoice.id,
            invoice_payment_id: payment.id,
            date: input.date,
            remaining: newRemaining,
          },
        });

        return {
          ...payment,
          invoice_outlet: {
            id: invoice.id,
            invoice_no: invoice.invoice_no,
          },
          total: invoice.total,
          total_paid: totalPaid.plus(amount),
          remaining: newRemaining,
          is_paid_off: newRemaining.isZero(),
        };
      }, SERIALIZABLE);
    } catch (error) {
      this.handleError(error);
    }
  }

  findAll(invoiceId?: number) {
    return this.prisma.invoicePayment.findMany({
      where:
        invoiceId !== undefined
          ? { invoice_outlet_id: invoiceId }
          : {},
      include: {
        invoiceOutlet: {
          select: {
            id: true,
            invoice_no: true,
            payment_type: true,
            outlet: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { id: 'desc' },
    });
  }

  async findOne(id: number) {
    const payment = await this.prisma.invoicePayment.findUnique({
      where: { id },
      include: {
        invoiceOutlet: {
          select: {
            id: true,
            invoice_no: true,
            payment_type: true,
            outlet: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
      },
    });

    if (!payment) {
      throw new NotFoundException(
        `Invoice payment ${id} tidak ditemukan`,
      );
    }

    return payment;
  }

  async remove(id: number) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const payment = await tx.invoicePayment.findUnique({
          where: { id },
        });

        if (!payment) {
          throw new NotFoundException(
            `Invoice payment ${id} tidak ditemukan`,
          );
        }

        const latest = await tx.invoicePayment.findFirst({
          where: {
            invoice_outlet_id: payment.invoice_outlet_id,
          },
          orderBy: { id: 'desc' },
          select: { id: true },
        });

        if (latest?.id !== id) {
          throw new BadRequestException(
            'Hanya pembayaran terakhir pada invoice ini yang bisa dihapus',
          );
        }

        await tx.outletReceivableCard.deleteMany({
          where: { invoice_payment_id: id },
        });

        return tx.invoicePayment.delete({
          where: { id },
        });
      }, SERIALIZABLE);
    } catch (error) {
      this.handleError(error, id);
    }
  }

  private handleError(error: unknown, id?: number): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      switch (error.code) {
        case 'P2003':
          throw new BadRequestException(
            'Referensi data tidak valid',
          );

        case 'P2025':
          throw new NotFoundException(
            `Invoice payment ${id ?? ''} tidak ditemukan`,
          );

        case 'P2034':
          throw new BadRequestException(
            'Terjadi bentrok dengan transaksi lain. Silakan ulangi pembayaran.',
          );
      }
    }

    throw error;
  }
}
