
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { docPrefix, nextDocNo } from '../../common/utils/doc-number.util';
import { SourceTypesService } from '../source-types/source-types.service';
import { StockCoreService } from '../stock-core/stock-core.service';

import { CreateProductOutDto } from './dto/create-product-out.dto';
import { UpdateProductOutDto } from './dto/update-product-out.dto';

const include = {
  details: {
    include: {
      product: { select: { id: true, code: true, name: true } },
    },
  },
  warehouse: true,
  sourceType: { select: { id: true, code: true, name: true } },
} satisfies Prisma.ProductOutInclude;

type Allocation = {
  product_id: number;
  batch: string;
  qty: number;
  expired_date: Date;
};

@Injectable()
export class ProductOutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sourceTypes: SourceTypesService,
    private readonly stockCore: StockCoreService,
  ) {}

  /** Tanggal dokumen tidak boleh lebih dari hari ini (zona waktu Jakarta). */
  private assertNotFuture(date: Date) {
    const today = new Date().toLocaleDateString('en-CA', {
      timeZone: 'Asia/Jakarta',
    });

    if (date.toISOString().slice(0, 10) > today) {
      throw new BadRequestException(
        'Tanggal transaksi tidak boleh melebihi hari ini',
      );
    }
  }

  /**
   * Gudang mengeluarkan barang berdasarkan batch yang dipilih.
   * Stok langsung berkurang sesuai produk dan batch.
   * Untuk Sales Kanvas: stok_sales bertambah, kasbon produk -> ONLOADING
   * dan plan -> LOADING dalam transaction yang sama.
   */
  async create(dto: CreateProductOutDto, userId?: number) {
    const { details, ...header } = dto;

    try {
      this.assertNotFuture(header.date);

      const source = await this.sourceTypes.assertUsable(
        header.source_type_id,
        'OUT',
      );

      const isKanvas = source.code === 'SALES_KANVAS';

      if (
        !isKanvas &&
        (header.sales_kanvas_plan_id || header.sales_kanvas_kasbon_product_id)
      ) {
        throw new BadRequestException(
          'Plan dan kasbon hanya untuk sumber Sales Kanvas',
        );
      }

      return await this.prisma.$transaction(
        async (tx) => {
          // Dicek di dalam transaction agar kasbon tidak di-loading dua kali.
          if (isKanvas) {
            await this.assertLoadingAllowed(tx, header, details);
          }

          // Validasi stok berdasarkan produk dan batch yang dipilih.
          const allocations = await this.allocateSelectedBatches(
            tx,
            header.warehouse_id,
            header.date,
            details,
          );

          const transaction_no = await this.generateNo(tx, header.date);

          const created = await tx.productOut.create({
            data: {
              ...header,
              transaction_no,
              created_by: userId,
              details: {
                create: allocations.map((a) => ({
                  product_id: a.product_id,
                  batch: a.batch,
                  qty: a.qty,
                })),
              },
            },
            include: { details: true },
          });

          const expiryOf = new Map(
            allocations.map((a) => [
              `${a.product_id}|${a.batch}`,
              a.expired_date,
            ]),
          );

          await tx.batchMutation.createMany({
            data: created.details.map((detail) => ({
              date: created.date,
              product_id: detail.product_id,
              warehouse_id: created.warehouse_id,
              sales_kanvas_plan_id: created.sales_kanvas_plan_id,
              product_out_detail_id: detail.id,
              batch: detail.batch as string,
              expired_date: expiryOf.get(
                `${detail.product_id}|${detail.batch}`,
              ) as Date,
              direction: 'OUT' as const,
              qty: detail.qty,
            })),
          });

          if (isKanvas) {
            // Barang pindah dari gudang ke stok sales (per batch).
            for (const detail of created.details) {
              await this.stockCore.addSales(tx, {
                plan_id: header.sales_kanvas_plan_id!,
                product_id: detail.product_id,
                batch: detail.batch as string,
                expired_date: expiryOf.get(
                  `${detail.product_id}|${detail.batch}`,
                ) as Date,
                qty: detail.qty,
              });
            }

            // Kasbon yang sudah ACC berubah menjadi ONLOADING.
            await tx.salesKanvasKasbonProduct.update({
              where: { id: header.sales_kanvas_kasbon_product_id! },
              data: { status: 'ONLOADING' },
            });

            await tx.salesKanvasPlan.update({
              where: { id: header.sales_kanvas_plan_id! },
              data: { status: 'LOADING' },
            });
          }

          return tx.productOut.findUniqueOrThrow({
            where: { id: created.id },
            include,
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      this.handleError(error);
    }
  }

  /**
   * Loading hanya diperbolehkan jika:
   * - Plan berstatus DISETUJUI atau LOADING.
   * - Kasbon Barang milik Plan tersebut.
   * - Kasbon Barang sudah ACC.
   * - Kuantitas Product Out tidak melebihi isi Kasbon.
   */
  private async assertLoadingAllowed(
    tx: Prisma.TransactionClient,
    header: {
      sales_kanvas_plan_id?: number;
      sales_kanvas_kasbon_product_id?: number;
    },
    details: CreateProductOutDto['details'],
  ) {
    if (!header.sales_kanvas_plan_id) {
      throw new BadRequestException(
        'Plan wajib diisi untuk sumber Sales Kanvas',
      );
    }

    if (!header.sales_kanvas_kasbon_product_id) {
      throw new BadRequestException(
        'Kasbon produk wajib dipilih untuk sumber Sales Kanvas',
      );
    }

    const plan = await tx.salesKanvasPlan.findUnique({
      where: { id: header.sales_kanvas_plan_id },
    });

    if (!plan) {
      throw new NotFoundException('Plan tidak ditemukan');
    }

    if (!['DISETUJUI', 'LOADING'].includes(plan.status)) {
      throw new BadRequestException(
        'Product Out hanya dapat dibuat untuk plan yang sudah Disetujui',
      );
    }

    const bon = await tx.salesKanvasKasbonProduct.findUnique({
      where: { id: header.sales_kanvas_kasbon_product_id },
      include: { details: true },
    });

    if (!bon || bon.sales_kanvas_plan_id !== plan.id) {
      throw new BadRequestException(
        'Kasbon produk tidak sesuai dengan plan',
      );
    }

    // Product Out hanya boleh menggunakan Kasbon yang sudah disetujui SPV.
    if (bon.status !== 'ACC') {
      throw new BadRequestException(
        bon.status === 'ONLOADING'
          ? `Kasbon ${bon.kasbon_no} sudah di-loading`
          : bon.status === 'REVISI'
            ? `Kasbon ${bon.kasbon_no} masih menunggu perbaikan`
            : bon.status === 'DRAFT'
              ? `Kasbon ${bon.kasbon_no} belum mendapat persetujuan`
              : `Kasbon ${bon.kasbon_no} berstatus ${bon.status} dan tidak dapat di-loading`,
      );
    }

    // Barang yang dikeluarkan tidak boleh melebihi isi kasbon.
    // Batas dihitung total per produk, meskipun batch berbeda.
    const limit = new Map(bon.details.map((d) => [d.product_id, d.qty]));
    const asked = new Map<number, number>();

    for (const d of details) {
      asked.set(
        d.product_id,
        (asked.get(d.product_id) ?? 0) + d.qty,
      );
    }

    for (const [productId, qty] of asked) {
      const max = limit.get(productId);

      if (max === undefined) {
        throw new BadRequestException(
          `Produk ${productId} tidak ada di kasbon ${bon.kasbon_no}`,
        );
      }

      if (qty > max) {
        throw new BadRequestException(
          `Produk ${productId} melebihi kasbon (maksimal ${max}, diminta ${qty})`,
        );
      }
    }
  }

  /**
   * Memvalidasi stok berdasarkan produk dan batch yang dipilih.
   *
   * - Tidak memilih batch secara otomatis.
   * - Batch harus tersedia di gudang yang dipilih.
   * - Saldo dihitung dari mutasi IN dikurangi OUT.
   * - Batch kedaluwarsa pada tanggal dokumen tidak dapat digunakan.
   * - Detail produk dan batch yang sama digabungkan kuantitasnya.
   */
  private async allocateSelectedBatches(
    tx: Prisma.TransactionClient,
    warehouseId: number,
    refDate: Date,
    details: CreateProductOutDto['details'],
  ): Promise<Allocation[]> {
    const need = new Map<
      string,
      { product_id: number; batch: string; qty: number }
    >();

    for (const detail of details) {
      const batch = detail.batch.trim();
      const key = `${detail.product_id}|${batch}`;

      const current = need.get(key);

      if (current) {
        current.qty += detail.qty;
      } else {
        need.set(key, {
          product_id: detail.product_id,
          batch,
          qty: detail.qty,
        });
      }
    }

    const requested = [...need.values()];

    const productIds = [...new Set(requested.map((d) => d.product_id))];
    const batchNumbers = [...new Set(requested.map((d) => d.batch))];

    const rows = await tx.batchMutation.findMany({
      where: {
        warehouse_id: warehouseId,
        product_id: { in: productIds },
        batch: { in: batchNumbers },
      },
      select: {
        product_id: true,
        batch: true,
        expired_date: true,
        direction: true,
        qty: true,
      },
    });

    const batches = new Map<
      string,
      { product_id: number; batch: string; expired: Date; balance: number }
    >();

    for (const row of rows) {
      const key = `${row.product_id}|${row.batch}`;

      const current = batches.get(key) ?? {
        product_id: row.product_id,
        batch: row.batch,
        expired: row.expired_date,
        balance: 0,
      };

      current.balance += row.direction === 'IN' ? row.qty : -row.qty;
      batches.set(key, current);
    }

    const result: Allocation[] = [];

    for (const requestedBatch of requested) {
      const key = `${requestedBatch.product_id}|${requestedBatch.batch}`;
      const stocked = batches.get(key);

      const product = await tx.product.findUnique({
        where: { id: requestedBatch.product_id },
        select: { name: true },
      });

      const productName = product?.name ?? `produk ${requestedBatch.product_id}`;

      if (!stocked) {
        throw new BadRequestException(
          `Batch ${requestedBatch.batch} untuk ${productName} tidak ditemukan di gudang yang dipilih`,
        );
      }

      if (stocked.expired < refDate) {
        throw new BadRequestException(
          `Batch ${requestedBatch.batch} untuk ${productName} sudah kedaluwarsa`,
        );
      }

      if (stocked.balance <= 0) {
        throw new BadRequestException(
          `Stok batch ${requestedBatch.batch} untuk ${productName} kosong`,
        );
      }

      if (stocked.balance < requestedBatch.qty) {
        throw new BadRequestException(
          `Stok batch ${requestedBatch.batch} untuk ${productName} tidak cukup (tersedia ${stocked.balance}, diminta ${requestedBatch.qty})`,
        );
      }

      result.push({
        product_id: requestedBatch.product_id,
        batch: requestedBatch.batch,
        qty: requestedBatch.qty,
        expired_date: stocked.expired,
      });
    }

    return result;
  }

  findAll(filter: { sourceTypeId?: number; warehouseId?: number } = {}) {
    return this.prisma.productOut.findMany({
      where: {
        ...(filter.sourceTypeId && { source_type_id: filter.sourceTypeId }),
        ...(filter.warehouseId && { warehouse_id: filter.warehouseId }),
      },
      include,
      orderBy: { id: 'desc' },
    });
  }

  async findOne(id: number) {
    const data = await this.prisma.productOut.findUnique({
      where: { id },
      include,
    });

    if (!data) {
      throw new NotFoundException(`Product out ${id} not found`);
    }

    return data;
  }

  async update(id: number, dto: UpdateProductOutDto) {
    try {
      return await this.prisma.productOut.update({
        where: { id },
        data: dto,
        include,
      });
    } catch (error) {
      this.handleError(error, id);
    }
  }

  /**
   * Gudang membatalkan pengeluaran (setelah dihubungi supervisor):
   * - Stok gudang dipulihkan.
   * - Stok sales dikurangi.
   * - Kasbon Barang kembali menjadi ACC.
   * - Plan kembali Disetujui jika tidak ada Product Out lain.
   *
   * Ditolak kalau plan sudah punya invoice atau sudah Komplit.
   */
  async remove(id: number) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.productOut.findUniqueOrThrow({
            where: { id },
          });

          if (current.sales_kanvas_plan_id) {
            const plan = await tx.salesKanvasPlan.findUnique({
              where: { id: current.sales_kanvas_plan_id },
              select: { status: true },
            });

            if (plan?.status === 'KOMPLIT') {
              throw new BadRequestException(
                'Product Out tidak dapat dihapus karena plan sudah Komplit',
              );
            }

            const invoices = await tx.invoiceOutlet.count({
              where: {
                sales_kanvas_plan_id: current.sales_kanvas_plan_id,
              },
            });

            if (invoices > 0) {
              throw new BadRequestException(
                'Product Out tidak dapat dihapus karena plan sudah punya invoice penjualan',
              );
            }
          }

          // Pengeluaran kanvas: tarik kembali barang dari stok sales.
          if (
            current.sales_kanvas_plan_id &&
            current.sales_kanvas_kasbon_product_id
          ) {
            const outDetails = await tx.productOutDetail.findMany({
              where: { product_out_id: id },
              select: { product_id: true, batch: true, qty: true },
            });

            for (const detail of outDetails) {
              await this.stockCore.subSales(
                tx,
                current.sales_kanvas_plan_id,
                detail.product_id,
                detail.batch as string,
                detail.qty,
              );
            }
          }

          await tx.batchMutation.deleteMany({
            where: {
              productOutDetail: { product_out_id: id },
            },
          });

          const removed = await tx.productOut.delete({
            where: { id },
          });

          // Setelah Product Out dibatalkan, Kasbon kembali ke ACC.
          if (current.sales_kanvas_kasbon_product_id) {
            await tx.salesKanvasKasbonProduct.updateMany({
              where: {
                id: current.sales_kanvas_kasbon_product_id,
                status: 'ONLOADING',
              },
              data: { status: 'ACC' },
            });
          }

          if (current.sales_kanvas_plan_id) {
            const others = await tx.productOut.count({
              where: {
                sales_kanvas_plan_id: current.sales_kanvas_plan_id,
              },
            });

            if (others === 0) {
              await tx.salesKanvasPlan.updateMany({
                where: {
                  id: current.sales_kanvas_plan_id,
                  status: 'LOADING',
                },
                data: { status: 'DISETUJUI' },
              });
            }
          }

          return removed;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      this.handleError(error, id);
    }
  }

  private async generateNo(tx: Prisma.TransactionClient, date: Date) {
    const prefix = docPrefix('OUT', date);

    const last = await tx.productOut.findFirst({
      where: { transaction_no: { startsWith: prefix } },
      orderBy: { transaction_no: 'desc' },
      select: { transaction_no: true },
    });

    return nextDocNo(prefix, last?.transaction_no);
  }

  private handleError(error: unknown, id?: number): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      switch (error.code) {
        case 'P2002':
          throw new BadRequestException('Transaction number already exists');

        case 'P2003':
          throw new BadRequestException('Invalid reference');

        case 'P2025':
          throw new NotFoundException(`Product out ${id ?? ''} not found`);

        case 'P2034':
          throw new ConflictException(
            'Terjadi bentrok dengan transaksi lain, silakan coba lagi',
          );
      }
    }

    throw error;
  }
}
