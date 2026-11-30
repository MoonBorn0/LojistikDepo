const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log('Veritabanına SQL Trigger Ekleniyor...');
  
  try { 
    await prisma.$executeRawUnsafe(`DROP TRIGGER trg_CheckStock`); 
  } catch(e) {}

  const triggerSQL = `
    EXEC('
    CREATE TRIGGER trg_CheckStock
    ON Product
    AFTER UPDATE
    AS
    BEGIN
      SET NOCOUNT ON;
      INSERT INTO AuditLog (action, details, createdAt)
      SELECT 
        ''DB_TRIGGER_UYARI'',
        ''['' + i.name + ''] adlı ürünün stoğu kritik seviyeye ('' + CAST(i.quantity AS VARCHAR) + '') düştü! (Veritabanı Tetikleyicisi)'',
        GETDATE()
      FROM inserted i
      INNER JOIN deleted d ON i.id = d.id
      WHERE i.quantity <= i.minQuantity AND d.quantity > d.minQuantity;
    END;
    ');
  `;
  
  await prisma.$executeRawUnsafe(triggerSQL);
  console.log('Trigger başarıyla oluşturuldu! ✅ Artik stok azalinca DB kendi log tutacak.');
}

main().catch(console.error).finally(() => prisma.$disconnect());
