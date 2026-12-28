
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import {
  docPrefix,
  nextDocNo,
} from '../../common/utils/doc-number.util';
import { CreateSalesKanvasPlanDto } from './dto/create-sales-kanvas-plan.dto';
import { UpdateSalesKanvasPlanDto } from './dto/update-sales-kanvas-plan.dto';

const PLAN_INCLUDE = {
  employee: true,
  vehicle: true,
  marketArea: true,
  outlets: {
    include: {
      outlet: true,
    },
  },
  salesKanvasPersonil: {
    include: {
      employee: true,
    },
    orderBy: {
      id: 'asc',
    },
  },
  kasbonProducts: {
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
  },
  kasbonOperationals: {
    orderBy: {
      id: 'desc',
    },
  },
} as const;

@Injectable()
export class SalesKanvasPlansService {
  constructor(private readonly prisma: PrismaService) {}

  /** Validasi seluruh referensi karyawan, kendaraan, wilayah, dan outlet. */
  private async validateRefs(dto: {
    salesKanvasPlanPersonil?: {
      employee_id: number;
      position: string;
    }[];
    vehicle_id?: number | null;
    market_area_id?: number | null;
    outlet_ids?: number[];
  }) {
    if (dto.salesKanvasPlanPersonil !== undefined) {
      const employeeIds = dto.salesKanvasPlanPersonil.map(
        (personil) => personil.employee_id,
      );

      if (new Set(employeeIds).size !== employeeIds.length) {
        throw new BadRequestException(
          'Karyawan dalam personil plan tidak boleh duplikat',
        );
      }

      const employees = await this.prisma.employee.findMany({
        where: {
          id: {
            in: employeeIds,
          },
        },
        select: {
          id: true,
        },
      });

      if (employees.length !== employeeIds.length) {
        throw new BadRequestException(
          'Satu atau lebih karyawan pada personil plan tidak ditemukan',
        );
      }
    }

    if (dto.vehicle_id != null) {
      const vehicle = await this.prisma.vehicle.findUnique({
        where: {
          id: dto.vehicle_id,
        },
      });

      if (!vehicle) {
        throw new NotFoundException(
          `Kendaraan ${dto.vehicle_id} tidak ditemukan`,
        );
      }
    }

    if (dto.market_area_id != null) {
      const marketArea = await this.prisma.marketArea.findUnique({
        where: {
          id: dto.market_area_id,
        },
      });

      if (!marketArea) {
        throw new NotFoundException(
          `Wilayah kanvas ${dto.market_area_id} tidak ditemukan`,
        );
      }
    }

    if (dto.outlet_ids !== undefined) {
      if (new Set(dto.outlet_ids).size !== dto.outlet_ids.length) {
        throw new BadRequestException(
          'outlet_ids tidak boleh berisi ID duplikat',
        );
      }

      if (dto.outlet_ids.length > 0) {
        const outlets = await this.prisma.outlet.findMany({
          where: {
            id: {
              in: dto.outlet_ids,
            },
          },
          select: {
            id: true,
          },
        });

        if (outlets.length !== dto.outlet_ids.length) {
          throw new BadRequestException(
            'Satu atau lebih ID outlet tidak ditemukan',
          );
        }
      }
    }
  }

  /** Membuat nomor dokumen kasbon berdasarkan tanggal dan jenisnya. */
  private async nextKasbonNo(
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

  /** Tanggal kembali tidak boleh sebelum tanggal keberangkatan. */
  private assertDates(departure?: Date, ret?: Date | null) {
    if (departure && ret && ret < departure) {
      throw new BadRequestException(
        'Tanggal kembali tidak boleh sebelum tanggal berangkat',
      );
    }
  }

  /**
   * Satu karyawan hanya boleh memiliki satu plan pada tanggal keberangkatan
   * yang sama, baik sebagai karyawan utama maupun anggota personil.
   *
   * Semua status tetap dihitung, termasuk BATAL dan REVISI.
   */
  private async assertEmployeeDepartureDateUnique(args: {
    employeeIds: number[];
    departure: Date;
    excludeId?: number;
  }) {
    const employeeIds = [...new Set(args.employeeIds)];

    if (employeeIds.length === 0) {
      return;
    }

    const existingPlan = await this.prisma.salesKanvasPlan.findFirst({
      where: {
        departure_date: args.departure,
        OR: [
          {
            employee_id: {
              in: employeeIds,
            },
          },
          {
            salesKanvasPersonil: {
              some: {
                employee_id: {
                  in: employeeIds,
                },
              },
            },
          },
        ],
        ...(args.excludeId !== undefined
          ? {
              id: {
                not: args.excludeId,
              },
            }
          : {}),
      },
      select: {
        id: true,
        plan_no: true,
        status: true,
      },
    });

    if (existingPlan) {
      throw new BadRequestException(
        `Satu atau lebih karyawan sudah terdaftar pada plan ${existingPlan.plan_no} dengan tanggal keberangkatan yang sama. Status plan sebelumnya: ${existingPlan.status}. Silakan pilih tanggal keberangkatan lain.`,
      );
    }
  }

  /**
   * Validasi jadwal kendaraan.
   * Plan BATAL dan REVISI tidak dihitung untuk penggunaan kendaraan.
   */
  private async assertVehicleAvailable(args: {
    vehicle_id?: number | null;
    departure: Date;
    ret?: Date | null;
    excludeId?: number;
  }) {
    if (args.vehicle_id == null) {
      return;
    }

    const start = args.departure;
    const end = args.ret ?? args.departure;

    const vehicleClash = await this.prisma.salesKanvasPlan.findFirst({
      where: {
        vehicle_id: args.vehicle_id,
        status: {
          notIn: ['BATAL', 'REVISI'],
        },
        ...(args.excludeId !== undefined
          ? {
              id: {
                not: args.excludeId,
              },
            }
          : {}),
        departure_date: {
          lte: end,
        },
        OR: [
          {
            return_date: {
              gte: start,
            },
          },
          {
            return_date: null,
            departure_date: {
              gte: start,
            },
          },
        ],
      },
      select: {
        plan_no: true,
      },
    });

    if (vehicleClash) {
      throw new BadRequestException(
        `Kendaraan ini sudah digunakan oleh plan lain pada periode tersebut (${vehicleClash.plan_no})`,
      );
    }
  }

  /** Menangani constraint unik database. */
  private handleUniqueConstraint(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new BadRequestException(
        'Data plan mengalami konflik constraint unik. Periksa nomor plan, idempotency key, atau jadwal karyawan.',
      );
    }

    throw error;
  }

  /** Membuat Sales Kanvas Plan beserta personil, outlet, dan kedua kasbon. */
  async create(
    dto: CreateSalesKanvasPlanDto,
    userId: number,
    ip: string,
    idempotencyKey?: string,
  ) {
    try {
      if (idempotencyKey) {
        const existingPlan = await this.prisma.salesKanvasPlan.findUnique({
          where: {
            idempotency_key: idempotencyKey,
          },
          include: PLAN_INCLUDE,
        });

        if (existingPlan) {
          return existingPlan;
        }
      }

      await this.validateRefs(dto);

      this.assertDates(dto.departure_date, dto.return_date);

      const personils = dto.salesKanvasPlanPersonil;
      const primaryEmployeeId = personils[0].employee_id;

      await this.assertEmployeeDepartureDateUnique({
        employeeIds: personils.map((personil) => personil.employee_id),
        departure: dto.departure_date,
      });

      await this.assertVehicleAvailable({
        vehicle_id: dto.vehicle_id,
        departure: dto.departure_date,
        ret: dto.return_date,
      });

      const outletIds = dto.outlet_ids ?? [];
      const planNo = `RKN-${Date.now()}`;

      return await this.prisma.$transaction(async (tx) => {
        // 1. Membuat Plan.
        const plan = await tx.salesKanvasPlan.create({
          data: {
            plan_no: planNo,
            employee_id: primaryEmployeeId,
            vehicle_id: dto.vehicle_id ?? null,
            market_area_id: dto.market_area_id ?? null,
            departure_date: dto.departure_date,
            return_date: dto.return_date ?? null,
            status: 'DRAFT',
            idempotency_key: idempotencyKey ?? null,
          },
        });

        // 2. Menyimpan seluruh personil Plan.
        await tx.salesKanvasPlanPersonil.createMany({
          data: personils.map((personil) => ({
            sales_kanvas_plan_id: plan.id,
            employee_id: personil.employee_id,
            position: personil.position,
            user_id: userId,
            ip,
          })),
        });

        // 3. Menyimpan outlet Plan.
        if (outletIds.length > 0) {
          await tx.salesKanvasPlanOutlet.createMany({
            data: outletIds.map((outletId) => ({
              sales_kanvas_plan_id: plan.id,
              outlet_id: outletId,
            })),
          });
        }

        // 4. Memastikan semua produk kasbon tersedia.
        const productIds = dto.kasbon.details.map(
          (detail) => detail.product_id,
        );

        const products = await tx.product.findMany({
          where: {
            id: {
              in: productIds,
            },
          },
          select: {
            id: true,
          },
        });

        if (products.length !== productIds.length) {
          throw new BadRequestException(
            'Satu atau lebih produk pada Kasbon Plan tidak ditemukan',
          );
        }

        // 5. Membuat Kasbon Produk dengan status DRAFT.
        const kasbonProductNo = await this.nextKasbonNo(
          tx,
          'KBP',
          dto.kasbon.date,
          'product',
        );

        await tx.salesKanvasKasbonProduct.create({
          data: {
            kasbon_no: kasbonProductNo,
            sales_kanvas_plan_id: plan.id,
            employee_id: primaryEmployeeId,
            date: dto.kasbon.date,
            description: dto.kasbon.description,
            status: 'DRAFT',
            details: {
              create: dto.kasbon.details.map((detail) => ({
                product_id: detail.product_id,
                qty: detail.qty,
              })),
            },
          },
        });

        // 6. Membuat Kasbon Operasional dengan status DRAFT.
        const kasbonOperationalNo = await this.nextKasbonNo(
          tx,
          'KBO',
          dto.kasbon.date,
          'operational',
        );

        await tx.salesKanvasKasbonOperational.create({
          data: {
            kasbon_no: kasbonOperationalNo,
            sales_kanvas_plan_id: plan.id,
            employee_id: primaryEmployeeId,
            date: dto.kasbon.date,
            amount: dto.kasbon.operational.amount,
            purpose: dto.kasbon.operational.purpose,
            status: 'DRAFT',
          },
        });

        // 7. Mengembalikan Plan beserta seluruh relasinya.
        return tx.salesKanvasPlan.findUnique({
          where: {
            id: plan.id,
          },
          include: PLAN_INCLUDE,
        });
      });
    } catch (error) {
      if (idempotencyKey) {
        const existingPlan = await this.prisma.salesKanvasPlan.findUnique({
          where: {
            idempotency_key: idempotencyKey,
          },
          include: PLAN_INCLUDE,
        });

        if (existingPlan) {
          return existingPlan;
        }
      }

      this.handleUniqueConstraint(error);
    }
  }

  /** Mengambil semua plan. */
  async findAll() {
    return this.prisma.salesKanvasPlan.findMany({
      include: PLAN_INCLUDE,
      orderBy: {
        id: 'desc',
      },
    });
  }

  /** Mengambil detail satu plan. */
  async findOne(id: number) {
    const plan = await this.prisma.salesKanvasPlan.findUnique({
      where: {
        id,
      },
      include: PLAN_INCLUDE,
    });

    if (!plan) {
      throw new NotFoundException(
        `Sales Kanvas Plan dengan ID ${id} tidak ditemukan`,
      );
    }

    return plan;
  }

  /** Mengubah plan. Hanya plan berstatus DRAFT yang bisa diedit. */
  async update(
    id: number,
    dto: UpdateSalesKanvasPlanDto,
    userId: number,
    ip: string,
  ) {
    const current = await this.findOne(id);

    if (current.status !== 'DRAFT') {
      throw new BadRequestException(
        'Plan hanya dapat diubah saat berstatus Draft',
      );
    }

    await this.validateRefs(dto);

    const personils =
      dto.salesKanvasPlanPersonil ??
      current.salesKanvasPersonil.map((personil) => ({
        employee_id: personil.employee_id,
        position: personil.position,
      }));

    // Fallback untuk plan lama yang belum memiliki data personil.
    const primaryEmployeeId =
      personils.length > 0
        ? personils[0].employee_id
        : current.employee_id;

    const departureDate =
      dto.departure_date ?? current.departure_date;

    const returnDate =
      dto.return_date !== undefined
        ? dto.return_date
        : current.return_date;

    const vehicleId =
      dto.vehicle_id !== undefined
        ? dto.vehicle_id
        : current.vehicle_id;

    this.assertDates(departureDate, returnDate);

    await this.assertEmployeeDepartureDateUnique({
      employeeIds: [
        primaryEmployeeId,
        ...personils.map((personil) => personil.employee_id),
      ],
      departure: departureDate,
      excludeId: id,
    });

    await this.assertVehicleAvailable({
      vehicle_id: vehicleId,
      departure: departureDate,
      ret: returnDate,
      excludeId: id,
    });

    const updateData: {
      employee_id?: number;
      vehicle_id?: number | null;
      market_area_id?: number | null;
      departure_date?: Date;
      return_date?: Date | null;
    } = {};

    if (
      dto.salesKanvasPlanPersonil !== undefined ||
      personils.length > 0
    ) {
      updateData.employee_id = primaryEmployeeId;
    }

    if (dto.vehicle_id !== undefined) {
      updateData.vehicle_id = dto.vehicle_id;
    }

    if (dto.market_area_id !== undefined) {
      updateData.market_area_id = dto.market_area_id;
    }

    if (dto.departure_date !== undefined) {
      updateData.departure_date = dto.departure_date;
    }

    if (dto.return_date !== undefined) {
      updateData.return_date = dto.return_date;
    }

    const outletIds = dto.outlet_ids;

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.salesKanvasPlan.update({
          where: {
            id,
          },
          data: updateData,
        });

        if (dto.salesKanvasPlanPersonil !== undefined) {
          await tx.salesKanvasPlanPersonil.deleteMany({
            where: {
              sales_kanvas_plan_id: id,
            },
          });

          await tx.salesKanvasPlanPersonil.createMany({
            data: personils.map((personil) => ({
              sales_kanvas_plan_id: id,
              employee_id: personil.employee_id,
              position: personil.position,
              user_id: userId,
              ip,
            })),
          });
        }

        if (outletIds !== undefined) {
          await tx.salesKanvasPlanOutlet.deleteMany({
            where: {
              sales_kanvas_plan_id: id,
            },
          });

          if (outletIds.length > 0) {
            await tx.salesKanvasPlanOutlet.createMany({
              data: outletIds.map((outletId) => ({
                sales_kanvas_plan_id: id,
                outlet_id: outletId,
              })),
            });
          }
        }

        return tx.salesKanvasPlan.findUnique({
          where: {
            id,
          },
          include: PLAN_INCLUDE,
        });
      });
    } catch (error) {
      this.handleUniqueConstraint(error);
    }
  }
}
