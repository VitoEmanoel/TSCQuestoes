-- Imagem de alternativa: só acrescenta uma coluna opcional, não apaga nem altera dados.

-- AlterTable
ALTER TABLE "Asset" ADD COLUMN     "optionId" TEXT;

-- CreateIndex
CREATE INDEX "Asset_optionId_idx" ON "Asset"("optionId");

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "Option"("id") ON DELETE SET NULL ON UPDATE CASCADE;
