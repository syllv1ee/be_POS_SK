/*
  Warnings:

  - A unique constraint covering the columns `[idempotency_key]` on the table `invoice_outlet` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "invoice_outlet" ADD COLUMN     "idempotency_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "invoice_outlet_idempotency_key_key" ON "invoice_outlet"("idempotency_key");
