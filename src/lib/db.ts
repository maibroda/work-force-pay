import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { buildRelations, openResult, planFor, type Opener } from "@/lib/sealed-read";

// Prisma with the node-postgres driver adapter (query compiler — no native engine binary required).
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const relations = buildRelations(Prisma.dmmf.datamodel.models);

// The key service reads its keys through this client, so it is loaded when first needed rather than when this file loads.
const open: Opener = async (orgId, place, stored) => (await import("@/server/services/field-keys")).openValue(orgId, place, stored);

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const base = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  // D8-5 (docs/plans/d8-foundation.md): every read opens sealed bank, tax and pension numbers (src/lib/sealed-read.ts), so nothing that reads them has to know they can be sealed.
  // Values that are not sealed pass through untouched, and nothing here writes.
  const extended = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, args, query }) {
          const { args: wide, plan } = planFor(model, args, relations);
          const result = await query(wide as typeof args);
          await openResult(model, result, plan, relations, open);
          return result;
        },
      },
    },
  });
  return extended as unknown as PrismaClient;
}

export const db: PrismaClient = globalForPrisma.prisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export type Db = PrismaClient;
