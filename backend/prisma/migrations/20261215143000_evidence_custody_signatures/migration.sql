-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');

-- DropIndex
DROP INDEX IF EXISTS "evidence_evidenceNumber_key";

-- AlterTable
ALTER TABLE "evidence_transfers"
ADD COLUMN "initiatedById" TEXT,
ADD COLUMN "status" "TransferStatus" NOT NULL DEFAULT 'ACCEPTED',
ADD COLUMN "newStatus" "EvidenceStatus",
ADD COLUMN "signature" TEXT,
ADD COLUMN "receiverSignature" TEXT,
ADD COLUMN "acceptedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "evidence_caseId_evidenceNumber_key" ON "evidence"("caseId", "evidenceNumber");

-- CreateIndex
CREATE INDEX "evidence_transfers_status_idx" ON "evidence_transfers"("status");

-- AddForeignKey
ALTER TABLE "evidence_transfers"
ADD CONSTRAINT "evidence_transfers_initiatedById_fkey"
FOREIGN KEY ("initiatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
