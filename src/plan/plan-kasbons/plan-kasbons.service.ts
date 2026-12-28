
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { docPrefix, nextDocNo } from '../../common/utils/doc-number.util';
import { PlanKasbonDto } from './dto/plan-kasbon.dto';

@Injectable()
export class PlanKasbonsService {
  constructor(private readonly prisma: PrismaService) {}

  private async getPlan(planId: number) {
    const plan = await this.prisma.salesKanvasPlan.findUnique({
      where: { id: planId },
    });

    if (!plan) {
      throw new NotFoundException(`Plan ${planId} tidak ditemukan`);
    }

    return plan;
  }

  /**
   * Endpoint kompatibilitas untuk Plan lama
   * atau Plan yang belum memiliki data Kasbon.
   */
  async create(planId: number, dto: PlanKasbonDto) {
    const plan = await this.getPlan(planId);

    const [hasProduct, hasOperational] = await Promise.all([
      this.prisma.salesKanvasKasbonProduct.findFirst({
        where: {
          sales_kanvas_plan_id: planId,
          status: { not: 'BATAL' },
        },
        select: { id: true },
      }),
      this.prisma.salesKanvasKasbonOperational.findFirst({
        where: {
          sales_kanvas_plan_id: planId,
          status: { not: 'BATAL' },
        },
        select: { id: true },
      }),
    ]);

    if (hasProduct && hasOperational) {
      return this.findByPlan(planId);
    }

    if (hasProduct || hasOperational) {
      throw new BadRequestException(
        'Data Kasbon Plan tidak lengkap. Periksa Bon Barang dan Kasbon Operasional.',
      );
    }

    // Kasbon hanya dapat dibuat untuk Plan DRAFT atau DISETUJUI.
    if (!['DRAFT', 'DISETUJUI'].includes(plan.status)) {
      throw new BadRequestException(
        'Kasbon hanya dapat dibuat ketika Plan berstatus Draft atau Disetujui.',
      );
    }

    await this.assertProducts(dto);

    await this.prisma.$transaction(async (tx) => {
      await tx.salesKanvasKasbonProduct.create({
        data: {
          kasbon_no: await this.nextNo(tx, 'KBP', dto.date, 'product'),
          sales_kanvas_plan_id: planId,
          employee_id: plan.employee_id,
          date: dto.date,
          description: dto.description,
          status: 'DRAFT',
          details: {
            create: dto.details.map((detail) => ({
              product_id: detail.product_id,
              qty: detail.qty,
            })),
          },
        },
      });

      await tx.salesKanvasKasbonOperational.create({
        data: {
          kasbon_no: await this.nextNo(
            tx,
            'KBO',
            dto.date,
            'operational',
          ),
          sales_kanvas_plan_id: planId,
          employee_id: plan.employee_id,
          date: dto.date,
          amount: dto.operational.amount,
          purpose: dto.operational.purpose,
          status: 'DRAFT',
        },
      });
    });

    return this.findByPlan(planId);
  }

  /**
   * Mengubah Kasbon ketika Plan masih DRAFT
   * atau Plan lama sudah DISETUJUI.
   *
   * Kasbon Barang dan Operasional harus DRAFT atau REVISI.
   */
  async update(planId: number, dto: PlanKasbonDto) {
    const plan = await this.getPlan(planId);

    if (!['DRAFT', 'DISETUJUI'].includes(plan.status)) {
      throw new BadRequestException(
        'Kasbon hanya dapat diubah ketika Plan berstatus Draft atau Disetujui',
      );
    }

    const [product, operational] = await Promise.all([
      this.prisma.salesKanvasKasbonProduct.findFirst({
        where: {
          sales_kanvas_plan_id: planId,
          status: { not: 'BATAL' },
        },
        orderBy: { id: 'desc' },
      }),
      this.prisma.salesKanvasKasbonOperational.findFirst({
        where: {
          sales_kanvas_plan_id: planId,
          status: { not: 'BATAL' },
        },
        orderBy: { id: 'desc' },
      }),
    ]);

    if (!product || !operational) {
      throw new BadRequestException(
        'Bon Barang dan Kasbon Operasional harus tersedia sebelum diubah',
      );
    }

    if (!['DRAFT', 'REVISI'].includes(product.status)) {
      throw new BadRequestException(
        `Bon Barang berstatus ${product.status} dan tidak dapat diubah`,
      );
    }

    if (!['DRAFT', 'REVISI'].includes(operational.status)) {
      throw new BadRequestException(
        `Kasbon Operasional berstatus ${operational.status} dan tidak dapat diubah`,
      );
    }

    await this.assertProducts(dto);

    await this.prisma.$transaction(async (tx) => {
      const currentPlan = await tx.salesKanvasPlan.findFirst({
        where: {
          id: planId,
          status: {
            in: ['DRAFT', 'DISETUJUI'],
          },
        },
        select: { id: true },
      });

      if (!currentPlan) {
        throw new BadRequestException(
          'Status Plan sudah berubah. Silakan muat ulang data.',
        );
      }

      const updatedProduct =
        await tx.salesKanvasKasbonProduct.updateMany({
          where: {
            id: product.id,
            status: {
              in: ['DRAFT', 'REVISI'],
            },
          },
          data: {
            date: dto.date,
            description: dto.description ?? null,
            status: 'DRAFT',
            catatan_revisi: null,
            tgl_acc: null,
          },
        });

      if (updatedProduct.count !== 1) {
        throw new BadRequestException(
          'Status Bon Barang berubah. Silakan muat ulang data.',
        );
      }

      await tx.salesKanvasKasbonProductDetail.deleteMany({
        where: {
          sales_kanvas_kasbon_product_id: product.id,
        },
      });

      await tx.salesKanvasKasbonProductDetail.createMany({
        data: dto.details.map((detail) => ({
          sales_kanvas_kasbon_product_id: product.id,
          product_id: detail.product_id,
          qty: detail.qty,
        })),
      });

      const updatedOperational =
        await tx.salesKanvasKasbonOperational.updateMany({
          where: {
            id: operational.id,
            status: {
              in: ['DRAFT', 'REVISI'],
            },
          },
          data: {
            date: dto.date,
            amount: dto.operational.amount,
            purpose: dto.operational.purpose ?? null,
            status: 'DRAFT',
            catatan_revisi: null,
            tgl_acc: null,
          },
        });

      if (updatedOperational.count !== 1) {
        throw new BadRequestException(
          'Status Kasbon Operasional berubah. Silakan muat ulang data.',
        );
      }
    });

    return this.findByPlan(planId);
  }

  /** Mengambil Bon Barang dan Kasbon Operasional berdasarkan Plan. */
  async findByPlan(planId: number) {
    await this.getPlan(planId);

    const [kasbonProducts, kasbonOperationals] = await Promise.all([
      this.prisma.salesKanvasKasbonProduct.findMany({
        where: {
          sales_kanvas_plan_id: planId,
        },
        include: {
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
        },
        orderBy: {
          id: 'desc',
        },
      }),
      this.prisma.salesKanvasKasbonOperational.findMany({
        where: {
          sales_kanvas_plan_id: planId,
        },
        orderBy: {
          id: 'desc',
        },
      }),
    ]);

    return {
      kasbonProducts,
      kasbonOperationals,
    };
  }

  /** Validasi produk dan duplikasi produk pada Bon Barang. */
  private async assertProducts(dto: PlanKasbonDto) {
    const ids = dto.details.map((detail) => detail.product_id);
    const uniqueIds = [...new Set(ids)];

    if (uniqueIds.length !== ids.length) {
      throw new BadRequestException(
        'Produk pada bon barang tidak boleh duplikat',
      );
    }

    const found = await this.prisma.product.findMany({
      where: {
        id: {
          in: uniqueIds,
        },
      },
      select: {
        id: true,
      },
    });

    if (found.length !== uniqueIds.length) {
      throw new BadRequestException(
        'Satu atau lebih produk tidak ditemukan',
      );
    }
  }

  /** Membuat nomor dokumen Kasbon. */
  private async nextNo(
    tx: Prisma.TransactionClient,
    code: 'KBP' | 'KBO',
    date: Date,
    kind: 'product' | 'operational',
  ) {
    const prefix = docPrefix(code, date);
    const where = {
      kasbon_no: {
        startsWith: prefix,
      },
    };
    const orderBy = {
      kasbon_no: 'desc' as const,
    };
    const select = {
      kasbon_no: true,
    };

    const last =
      kind === 'product'
        ? await tx.salesKanvasKasbonProduct.findFirst({
            where,
            orderBy,
            select,
          })
        : await tx.salesKanvasKasbonOperational.findFirst({
            where,
            orderBy,
            select,
          });

    return nextDocNo(prefix, last?.kasbon_no);
  }
}
