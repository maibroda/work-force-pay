import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listCategories } from "@/server/services/employees";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { applyIndustryTemplateAction, createCategoryAction } from "@/app/actions/workforce";
import { industryTemplatePlans } from "@/server/services/industry-templates";

export default async function CategoriesPage() {
  const ctx = await requirePage("employee.view");
  const rows = await listCategories(ctx);
  const lists = can(ctx.role, "employee.manage") ? await industryTemplatePlans(ctx) : [];
  return (
    <>
      <PageHeader
        title="Employee categories"
        description="Categories drive the agreed client rate: CLIENT → CONTRACT → CATEGORY → STRUCTURE → RATE."
      />
      {lists.length > 0 && (
        <Section title="Start from a list for your line of work" description="Suggestions only: job names, with no pay, rate or term in them. Adding one creates ordinary categories you can edit, and never changes one you already have.">
          <div className="grid gap-4 sm:grid-cols-2">
            {lists.map((l) => (
              <div key={l.key} className="rounded-md border p-3 text-sm">
                <h3 className="font-semibold">{l.name}</h3>
                <p className="text-muted-foreground">{l.about}</p>
                <ul className="my-2 list-disc pl-5">
                  {l.categories.map((c) => (
                    <li key={c.code}>
                      {c.name} <span className="font-mono text-xs text-muted-foreground">{c.code}</span>
                    </li>
                  ))}
                </ul>
                {l.toAdd > 0 ? (
                  <>
                    <p className="mb-2 text-xs text-muted-foreground">
                      Would add {l.toAdd}
                      {l.skipped > 0 ? `; ${l.skipped} already there and left as they are` : ""}.
                    </p>
                    <SmartForm fields={[{ name: "key", label: "List", type: "hidden", defaultValue: l.key }]} action={applyIndustryTemplateAction} submitLabel={`Add ${l.toAdd} categories`} />
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">All of these are already in your categories.</p>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}
      {can(ctx.role, "employee.manage") && (
        <FormPanel title="Add category">
          <SmartForm
            fields={[
              { name: "code", label: "Code", required: true },
              { name: "name", label: "Name", required: true },
              { name: "description", label: "Description", span: 2 },
            ]}
            action={createCategoryAction}
          />
        </FormPanel>
      )}
      <Section title="Categories" flush>
        <Table>
          <THead>
            <TR>
              <TH>Code</TH>
              <TH>Name</TH>
              <TH>Description</TH>
              <TH className="text-right">Employees</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((c) => (
              <TR key={c.id}>
                <TD className="font-mono text-xs">{c.code}</TD>
                <TD>{c.name}</TD>
                <TD>{c.description ?? "—"}</TD>
                <TD className="text-right">{c._count.employees}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
