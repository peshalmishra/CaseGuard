-- AlterTable
ALTER TABLE "ledger_blocks"
ADD COLUMN "metadataHash" TEXT,
ADD COLUMN "signer" TEXT;
