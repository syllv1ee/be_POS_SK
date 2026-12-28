
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service';
import { DecideKasbonProductDto } from './dto/decide-kasbon-product.dto';

const include = {
  details: {
    include: {
      product: {
        select: {
          id: true,
          code: true,
          name: true,
        },
      },
    },
  },
  employee: {
    select: {
      id: true,
      name: true,
    },
  },
};

@Injectable()
export class KasbonProductsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(planId?: number) {
    return this.prisma.salesKanvasKasbonProduct.findMany({
      where: {
        sales_kanvas_plan_id: planId,
      },
      include,
      orderBy: {
        id: 'desc',
      },
    });
  }

  findOne(id: number) {
    return this.prisma.salesKanvasKasbonProduct.findUniqueOrThrow({
      where: {
        id,
      },
      include,
    });
  }

  /**
   * Keputusan Supervisor untuk Kasbon Barang:
   * DRAFT -> ACC
   * DRAFT -> REVISI
   */
  async decide(id: number, dto: DecideKasbonProductDto) {
    return this.prisma.$transaction(async (tx) => {
      const bon = await tx.salesKanvasKasbonProduct.findUnique({
        where: {
          id,
        },
        include: {
          details: true,
        },
      });

      if (!bon) {
        throw new NotFoundException(
          `Kasbon Barang ${id} tidak ditemukan`,
        );
      }

      if (bon.status !== 'DRAFT') {
        throw new BadRequestException(
          `Kasbon ${bon.kasbon_no} berstatus ${bon.status} dan tidak dapat diputuskan`,
        );
      }

      const plan = await tx.salesKanvasPlan.findUnique({
        where: {
          id: bon.sales_kanvas_plan_id,
        },
        select: {
          status: true,
        },
      });

      if (!plan || plan.status !== 'DISETUJUI') {
        throw new BadRequestException(
          'Kasbon hanya dapat diputuskan ketika Plan berstatus Disetujui',
        );
      }

      if (dto.status === 'REVISI' && !dto.note?.trim()) {
        throw new BadRequestException(
          'Catatan revisi wajib diisi',
        );
      }

      const result = await tx.salesKanvasKasbonProduct.updateMany({
        where: {
          id,
          status: 'DRAFT',
        },
        data:
          dto.status === 'ACC'
            ? {
                status: 'ACC',
                tgl_acc: new Date(),
                catatan_revisi: null,
              }
            : {
                status: 'REVISI',
                tgl_acc: null,
                catatan_revisi: dto.note!.trim(),
              },
      });

      if (result.count !== 1) {
        throw new BadRequestException(
          'Status Kasbon berubah. Silakan muat ulang data.',
        );
      }

      return tx.salesKanvasKasbonProduct.findUniqueOrThrow({
        where: {
          id,
        },
        include,
      });
    });
  }
}
