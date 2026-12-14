import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
const prisma = new PrismaClient();
async function main() {
  const c = await prisma.company.create({ data: { name: 'Demo Contracting Co.', contactEmail: 'ap@demo.example', creditLimit: 50000 } });
  const r = await prisma.restaurant.create({ data: { code: '1', name: 'Demo Restaurant', pinCode: await bcrypt.hash('1234', 10) } });
  console.log('Company ID   :', c.id);
  console.log('Restaurant ID:', r.id, '(cashier PIN 1234 - change it!)');
}
main().finally(() => prisma.$disconnect());
