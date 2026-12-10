-- Reverses 20270209090000_tenant_owner: removes the Tenant Owner history table and its guard.
-- The history of who owned each company is lost when this is run. Pre-check (rows that would be lost):  SELECT count(*) FROM "TenantOwnerDesignation";
DROP TRIGGER IF EXISTS "TenantOwnerDesignation_guard" ON "TenantOwnerDesignation";
DROP FUNCTION IF EXISTS "tenant_owner_designation_guard"();
DROP TABLE IF EXISTS "TenantOwnerDesignation";
