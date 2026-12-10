import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { buildRelations, openResult, planFor, type Opener } from "@/lib/sealed-read";
import { sealWrite, type Writer } from "@/lib/sealed-write";

// Prisma with the node-postgres driver adapter (query compiler — no native engine binary required).
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const relations = buildRelations(Prisma.dmmf.datamodel.models);

// The key service reads its keys through this client, so it is loaded when first needed rather than when this file loads.
const open: Opener = async (orgId, place, stored) => (await import("@/server/services/field-keys")).openValue(orgId, place, stored);

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const base = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const writer: Writer = {
    newId: () => randomUUID(),
    seal: async (orgId, place, plain) => (await import("@/server/services/field-keys")).sealValue(orgId, place, plain),
    protect: async (orgId, kind, place, plain) => (await import("@/server/services/field-keys")).protectValue(orgId, kind, place, plain),
    rowOf: async (model, where) => {
      const delegate = (base as unknown as Record<string, { findUnique(a: unknown): Promise<{ id: string; organizationId: string } | null> }>)[model.charAt(0).toLowerCase() + model.slice(1)];
      return delegate.findUnique({ where, select: { id: true, organizationId: true } });
    },
  };
  // D8 (docs/plans/d8-foundation.md): every WRITE seals bank, tax and pension numbers (src/lib/sealed-write.ts) and every READ opens them (src/lib/sealed-read.ts), so nothing that reads
  // or writes them has to know they are sealed, and no write path can leave one in plain text. Values that are not sealed pass through reads untouched; rows already in the database
  // stay as they are until they are back-filled.
  const extended = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const written = await sealWrite(model, operation, args, relations, writer);
          const { args: wide, plan } = planFor(model, written, relations);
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
