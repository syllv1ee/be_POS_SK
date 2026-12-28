import "dotenv/config";
import { PrismaClient, StockDirection } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import * as bcrypt from "bcrypt";
import * as pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

// Super Admin dibuat lebih dulu agar konsisten mendapat id=1 di DB baru.
const ROLES = ["Super Admin", "Sales", "Supervisior"];

// Master data: default-nya hanya Super Admin.
const MASTER_PERMISSIONS = [
  "employee:write",
  "market-area:write",
  "vehicle:write",
  "price-type:write",
  "outlet:write",
  "product:write",
  "product-price:write",
  "warehouse:write",
];

// Manajemen akses dan persetujuan.
const ACCESS_PERMISSIONS = [
  "user:read",
  "user:write",
  "role:write",
  "permission:write",
  "sales-kanvas-plan:approve",
  "kasbon-product:approve",
  "kasbon-product:cancel-loading",
  "stock:read",
];

// Transaksi kanvas: boleh dikerjakan role Sales.
const TRANSACTION_PERMISSIONS = [
  "sales-kanvas-plan:write",
  "kasbon-product:write",
  "kasbon-operational:write",
  "product-out:write",
  "product-in:write",
  "invoice-outlet:write",
  "invoice-payment:write",
  "invoice-return:write",
  "receivable:read",

  // Visit
  "visit:read",
  "visit:write",
];

// Peta role -> daftar izin.
// Super Admin tidak perlu didaftarkan karena bypass di PermissionsGuard.
const ROLE_PERMISSIONS: Record<string, string[]> = {
  Sales: [
    ...TRANSACTION_PERMISSIONS,
    "employee:write",
  ],

  // Supervisor bertugas menyetujui Plan dan Kasbon Barang.
  Supervisior: [
    "sales-kanvas-plan:approve",
    "kasbon-product:approve",
  ],
};

// Tipe sumber transaksi gudang.
const SOURCE_TYPES: {
  direction: StockDirection;
  code: string;
  name: string;
}[] = [
  // Penerimaan
  { direction: "IN", code: "PRODUKSI", name: "Produksi" },
  { direction: "IN", code: "SALES_KANVAS", name: "Sales Kanvas" },
  { direction: "IN", code: "TOKO", name: "Toko" },

  // Pengeluaran
  { direction: "OUT", code: "TOKO", name: "Toko" },
  { direction: "OUT", code: "SALES_COUNTER", name: "Sales Counter" },
  { direction: "OUT", code: "SALES_KANVAS", name: "Sales Kanvas" },
];

// Permission lama yang controller-nya sudah tidak ada.
const OBSOLETE_PERMISSIONS = [
  "plan:read",
  "plan:write",
  "kasbon-material-type:write",
];

async function main() {
  // 1. Role
  for (const name of ROLES) {
    await prisma.role.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  // 2. Bersihkan permission lama.
  await prisma.permission.deleteMany({
    where: { name: { in: OBSOLETE_PERMISSIONS } },
  });

  // 3. Buat semua permission.
  const ALL_PERMISSIONS = [
    ...MASTER_PERMISSIONS,
    ...ACCESS_PERMISSIONS,
    ...TRANSACTION_PERMISSIONS,
  ];

  for (const name of ALL_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  // 4. Hubungkan permission ke role.
  for (const [roleName, permNames] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: roleName },
    });

    for (const name of permNames) {
      const perm = await prisma.permission.findUniqueOrThrow({
        where: { name },
      });

      await prisma.permissionRole.upsert({
        where: {
          permission_id_role_id: {
            permission_id: perm.id,
            role_id: role.id,
          },
        },
        update: {},
        create: {
          permission_id: perm.id,
          role_id: role.id,
        },
      });
    }
  }

  // 5. Tipe sumber transaksi gudang.
  for (const source of SOURCE_TYPES) {
    await prisma.sourceType.upsert({
      where: {
        direction_code: {
          direction: source.direction,
          code: source.code,
        },
      },
      update: {
        name: source.name,
        is_active: true,
      },
      create: {
        ...source,
        is_active: true,
      },
    });
  }

  // Nonaktifkan sumber yang tidak ada dalam daftar.
  await prisma.sourceType.updateMany({
    where: {
      NOT: {
        OR: SOURCE_TYPES.map((source) => ({
          direction: source.direction,
          code: source.code,
        })),
      },
    },
    data: {
      is_active: false,
    },
  });

  // 6. User awal dari environment.
  const username = process.env.SEED_USERNAME ?? "sales";
  const password = process.env.SEED_PASSWORD ?? "password";
  const roleName = process.env.SEED_ROLE ?? "Sales";

  const role = await prisma.role.findUniqueOrThrow({
    where: { name: roleName },
  });

  const user = await prisma.user.upsert({
    where: { username },
    update: {},
    create: {
      username,
      password: await bcrypt.hash(password, 10),
      name: "Nama Sales Admin",
      role_id: role.id,
    },
  });

  console.log(`Seeded roles: ${ROLES.join(", ")}`);
  console.log(`Seeded permissions: ${ALL_PERMISSIONS.length}`);
  console.log(`Seeded source types: ${SOURCE_TYPES.length}`);
  console.log(`Seeded user: ${user.username} (role: ${roleName})`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });