-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "shippingPaidByBuyer" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "shippingPaidByBuyer" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SupplierOrder" ADD COLUMN     "returnFee" INTEGER;
