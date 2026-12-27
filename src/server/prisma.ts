import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { __fixsolutionPrisma?: PrismaClient };

/**
 * Process-wide Prisma client for account/auth tables. Lazily constructed so
 * builds and memory-only tests never open a connection.
 */
export function getPrisma(): PrismaClient {
  if (!globalForPrisma.__fixsolutionPrisma) {
    globalForPrisma.__fixsolutionPrisma = new PrismaClient();
  }
  return globalForPrisma.__fixsolutionPrisma;
}

export async function disconnectPrisma(): Promise<void> {
  if (globalForPrisma.__fixsolutionPrisma) {
    await globalForPrisma.__fixsolutionPrisma.$disconnect();
    globalForPrisma.__fixsolutionPrisma = undefined;
  }
}
