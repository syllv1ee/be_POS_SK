
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ReceivableCardsService {
  constructor(private readonly prisma: PrismaService) {}

  findByOutlet(outletId: number) {
    return this.prisma.outletReceivableCard.findMany({
      where: { outlet_id: outletId },
      include: {
        invoiceOutlet: {
          select: {
            id: true,
            invoice_no: true,
            due_date: true,
          },
        },
      },
      orderBy: { id: 'asc' },
    });
  }

  async outstanding(outletId: number) {
    const invoices = await this.prisma.invoiceOutlet.findMany({
      where: {
        outlet_id: outletId,
        payment_type: 'TOP',
      },
      include: {
        payments: {
          select: { amount: true },
        },
      },
      orderBy: { date: 'asc' },
    });

    return invoices
      .map((inv) => {
        const paid = inv.payments.reduce(
          (acc, payment) => acc.plus(payment.amount),
          inv.total.mul(0),
        );

        return {
          invoice_outlet_id: inv.id,
          invoice_no: inv.invoice_no,
          due_date: inv.due_date,
          total: inv.total,
          paid,
          remaining: inv.total.minus(paid),
        };
      })
      .filter((invoice) => invoice.remaining.gt(0));
  }

  async outstandingAll() {
    const invoices = await this.prisma.invoiceOutlet.findMany({
      where: {
        payment_type: 'TOP',
      },
      include: {
        outlet: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        payments: {
          select: {
            amount: true,
          },
        },
      },
      orderBy: {
        date: 'asc',
      },
    });

    return invoices
      .map((invoice) => {
        const paid = invoice.payments.reduce(
          (acc, payment) => acc.plus(payment.amount),
          invoice.total.mul(0),
        );

        return {
          invoice_outlet_id: invoice.id,
          invoice_no: invoice.invoice_no,
          date: invoice.date,
          due_date: invoice.due_date,
          outlet: invoice.outlet,
          total: invoice.total,
          paid,
          remaining: invoice.total.minus(paid),
        };
      })
      .filter((invoice) => invoice.remaining.gt(0));
  }
}
