
import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

const kasbonDetailSchema = z
  .object({
    product_id: z.number().int().positive(),
    qty: z.number().int().positive(),
  })
  .strict();

const kasbonSchema = z
  .object({
    date: z.coerce.date(),
    description: z.string().optional(),
    details: z.array(kasbonDetailSchema).min(1, 'Minimal satu produk harus diisi'),
    operational: z
      .object({
        amount: z.number().positive('Nominal operasional harus lebih dari nol'),
        purpose: z.string().optional(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (data) =>
      new Set(data.details.map((item) => item.product_id)).size ===
      data.details.length,
    {
      message: 'Produk pada bon barang tidak boleh duplikat',
      path: ['details'],
    },
  );

export const createSalesKanvasPlanSchema = z
  .object({
    salesKanvasPlanPersonil: z
      .array(
        z
          .object({
            employee_id: z.number().int().positive(),
            position: z.string().trim().min(1, 'Posisi personil wajib diisi'),
          })
          .strict(),
      )
      .min(1, 'Minimal harus ada satu personil'),

    vehicle_id: z.number().int().positive().nullish(),
    market_area_id: z.number().int().positive().nullish(),

    departure_date: z.coerce.date(),

    return_date: z.preprocess(
      (value) => (value === null || value === '' ? null : value),
      z.coerce.date().nullish(),
    ),

    outlet_ids: z.array(z.number().int().positive()).optional(),

    kasbon: kasbonSchema,
  })
  .strict();

export class CreateSalesKanvasPlanDto extends createZodDto(
  createSalesKanvasPlanSchema,
) {}
