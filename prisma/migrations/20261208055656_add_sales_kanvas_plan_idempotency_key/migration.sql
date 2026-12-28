/*
  Warnings:

  - A unique constraint covering the columns `[idempotency_key]` on the table `rencana_kanvas` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "rencana_kanvas" ADD COLUMN     "idempotency_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "rencana_kanvas_idempotency_key_key" ON "rencana_kanvas"("idempotency_key");
