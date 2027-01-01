import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

function createPrismaClient() {
  const url = process.env.DATABASE_URL || "postgresql://localhost/placeholder";
  const adapter = new PrismaPg({
    connectionString: url,
    // Plan events and changes hold a connection while Stripe is asked, and use a second one meanwhile.
    max: 20,
    // With none free, an error soon rather than a wait for good.
    connectionTimeoutMillis: 10_000,
  });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma || createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
