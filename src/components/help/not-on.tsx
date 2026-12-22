import { PageHeader, Section } from "@/components/page";

/** What the Help pages show while HELP_CENTRE is not "on" (src/lib/help/switch.ts). The page answers normally (it is not an error), and shows no chapter. */
export function HelpNotOn() {
  return (
    <>
      <PageHeader title="Help" />
      <Section title="The Help Centre is not switched on">
        <p className="text-sm" data-testid="help-not-on">
          The user manual is not available in this installation yet. The person who looks after the server switches it on with the setting HELP_CENTRE=on.
        </p>
      </Section>
    </>
  );
}
