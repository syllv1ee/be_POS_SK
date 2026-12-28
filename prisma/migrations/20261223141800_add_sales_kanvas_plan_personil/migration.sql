-- CreateTable
CREATE TABLE "ts_sales_kanvas_personil" (
    "id" SERIAL NOT NULL,
    "sales_kanvas_plan_id" INTEGER NOT NULL,
    "employee_id" INTEGER NOT NULL,
    "position" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),
    "user_id" INTEGER NOT NULL,
    "ip" TEXT NOT NULL,

    CONSTRAINT "ts_sales_kanvas_personil_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "ts_sales_kanvas_personil"
ADD CONSTRAINT "ts_sales_kanvas_personil_sales_kanvas_plan_id_fkey"
FOREIGN KEY ("sales_kanvas_plan_id")
REFERENCES "rencana_kanvas"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ts_sales_kanvas_personil"
ADD CONSTRAINT "ts_sales_kanvas_personil_employee_id_fkey"
FOREIGN KEY ("employee_id")
REFERENCES "karyawan"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;