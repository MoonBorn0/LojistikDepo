const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log('Ürün stokları ve limitleri güncelleniyor...');
  const products = await prisma.product.findMany();
  let updatedCount = 0;
  for (const p of products) {
    const randomQty = Math.floor(Math.random() * 5001) + 5000; // 5000 - 10000 arası
    await prisma.product.update({
      where: { id: p.id },
      data: { 
        quantity: randomQty,
        minQuantity: 500
      }
    });
    updatedCount++;
  }
  console.log(`${updatedCount} adet ürün başarıyla güncellendi!`);
}

main().catch(console.error).finally(() => prisma.$disconnect());
