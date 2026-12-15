/**
 * Industry starter lists (docs/plans/industry-templates.md): job categories a company in a given line of work usually needs, to add in one step instead of one at a time.
 * A starter list is LABELS ONLY: a code, a name and a description. It carries no pay, rate, percentage, tax or contract term, so it can never decide what anyone is paid. Once added, the
 * categories are ordinary company categories, editable like any other. These lists are suggestions for the founder to correct; adding one never changes an existing category.
 * Pure: no database, so the same lists serve the page and the tests.
 */
export interface TemplateCategory {
  code: string;
  name: string;
  description: string;
}
export interface IndustryTemplate {
  key: string;
  name: string;
  about: string;
  categories: TemplateCategory[];
}

export const INDUSTRY_TEMPLATES: readonly IndustryTemplate[] = [
  {
    key: "SECURITY",
    name: "Security services",
    about: "Guarding companies that post people to client sites.",
    categories: [
      { code: "GUARD", name: "Security Guard", description: "Posted to a client site." },
      { code: "GUARD-SUP", name: "Guard Supervisor", description: "Supervises guards across one or more sites." },
      { code: "CCTV-OP", name: "CCTV Operator", description: "Monitors cameras and alarms." },
      { code: "ESCORT", name: "Escort and Close Protection", description: "Accompanies people or goods." },
      { code: "CONTROL-RM", name: "Control Room Officer", description: "Runs the control room and dispatch." },
    ],
  },
  {
    key: "CLEANING",
    name: "Cleaning and facility services",
    about: "Cleaning and facility management companies that place staff at client premises.",
    categories: [
      { code: "CLEANER", name: "Cleaner", description: "General cleaning at a client site." },
      { code: "HOUSEKEEPER", name: "Housekeeper", description: "Housekeeping in offices, hotels or residences." },
      { code: "CLEAN-SUP", name: "Cleaning Supervisor", description: "Supervises cleaners across sites." },
      { code: "FLOOR-TECH", name: "Floor and Machine Technician", description: "Operates floor and specialist cleaning machines." },
      { code: "FACILITY-TECH", name: "Facility Technician", description: "Routine maintenance at a client site." },
    ],
  },
  {
    key: "DRIVERS",
    name: "Driver outsourcing",
    about: "Companies that supply drivers and fleet staff to clients.",
    categories: [
      { code: "DRIVER", name: "Driver", description: "Drives a client's vehicle." },
      { code: "SNR-DRIVER", name: "Senior Driver", description: "Executive or long-haul driving." },
      { code: "DISPATCHER", name: "Dispatcher", description: "Schedules trips and vehicles." },
      { code: "FLEET-SUP", name: "Fleet Supervisor", description: "Supervises drivers and vehicle checks." },
    ],
  },
  {
    key: "ADMIN",
    name: "Administrative and office staffing",
    about: "Companies that supply office and administrative staff.",
    categories: [
      { code: "ADMIN-ASST", name: "Administrative Assistant", description: "General office administration." },
      { code: "RECEPTIONIST", name: "Receptionist", description: "Front desk and visitor handling." },
      { code: "CLERK", name: "Clerk", description: "Records, filing and data entry." },
      { code: "OFFICE-SUP", name: "Office Supervisor", description: "Supervises office staff placed at a client." },
    ],
  },
];

export const templateByKey = (key: string): IndustryTemplate | undefined => INDUSTRY_TEMPLATES.find((t) => t.key === key);

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * What adding a list would do to a company that already has these categories: add each one whose code AND name are not there yet. A category is treated as already there if the code
 * matches or the name matches (so "Security Guard" under a different code is not added a second time). Nothing existing is ever changed.
 */
export function planApplication(existing: Array<{ code: string; name: string }>, template: IndustryTemplate): { toAdd: TemplateCategory[]; skipped: Array<TemplateCategory & { because: string }> } {
  const codes = new Set(existing.map((c) => c.code.trim().toUpperCase()));
  const names = new Set(existing.map((c) => norm(c.name)));
  const toAdd: TemplateCategory[] = [];
  const skipped: Array<TemplateCategory & { because: string }> = [];
  for (const c of template.categories) {
    if (codes.has(c.code)) skipped.push({ ...c, because: `the code ${c.code} is already used` });
    else if (names.has(norm(c.name))) skipped.push({ ...c, because: `a category named "${c.name}" already exists` });
    else toAdd.push(c);
  }
  return { toAdd, skipped };
}
