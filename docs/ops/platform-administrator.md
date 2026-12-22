# Operating procedure: the platform administrator inside a bureau

For the founder. Plan: `docs/plans/threeroots-production-mark.md` (#429). Tool: `scripts/platform-admin.ts`. It is the only way to create the role that can mark a company as a production company, and it is used rarely: once to create it, and then briefly each time the mark is set or taken off.

**Before you start, check which database the tool will write to** (`DATABASE_URL`). Run every command with `--dry-run` first: it says what would happen and changes nothing. `--confirm` must repeat the bureau code exactly. The tool never prints an email, a name or a password back to you.

## 0. Before the first use
1. The bureau's staff two-factor start day must already be in force (the tool refuses otherwise). Check **Bureau, staff two-factor** and bring the day forward if needed.
2. HR and Finance should have signed the bureau's own PAYE, pension, employer-contribution and minimum wage rules in its own library. If they have not, the payroll gate (#423) will stop the bureau's own payroll the moment the company is marked as production.
3. Production email must be working: the person sets their own password through an emailed link.

## 1. Create it (once)
`npx tsx scripts/platform-admin.ts create --bureau <CODE> --email <address> --name "<name>" --operator "<who is running this>" --reason "<at least 20 characters: why>" --confirm <CODE>`

It is created **switched OFF**, with a random password that nobody sees. One per bureau.

## 2. Each time you need it
1. Switch it **on**: `... on --bureau <CODE> --email <address> --operator "<who>" --reason "<why>" --confirm <CODE>`.
2. First time only: open the sign-in page, choose **Forgot password**, and use the emailed link to set your own password. Then sign in. You will be sent to **My security** and cannot use anything else until two-factor is set up.
3. Open **Compliance, Activation** and mark the company as a production company (or take the mark off), with a reason.
4. Switch it **off**: `... off ...`. This ends every session and voids any reset link not yet used.

## 3. What it cannot do
It holds no payroll right (it cannot run, approve, export or see salary data), and it cannot exist in a client company or a company that is not a bureau. Every create, switch-on and switch-off is in the audit log with the operator's name and the reason (not the email or name).
