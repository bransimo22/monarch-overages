# Monarch Staffing Overages

Tracks building staffing hours against budget, works out overtime, sick, vacation and budget-overage billbacks, and exports invoice lines.

The site is served by GitHub Pages from the `docs/` folder on `main`.

## Data and privacy

This repository and the site contain **no company data**. Anyone with the link can open the site, but it starts empty: properties, budgets, employees, pay rates and timesheets are kept only in the browser they are entered in.

With a shared database connected (see below), data lives there instead and everyone signs in.

- Move data between browsers, or keep a copy, with **Rules and change log > Data > Download backup / Restore from backup**. Keep a backup after each month-end.
- Never commit timesheet exports, workbooks or backup files. `.gitignore` blocks the usual file types.

## Month-end process

The app opens on **Month-end steps**, which lists the ten steps in order and ticks off the ones it can check:

1. Update rates, staff, buildings and budgets that changed
2. Import the Timesheets Employee(s) Report for every week
3. Confirm this month's holidays
4. Set up new employees and properties
5. Review and correct the ledger
6. Review budget variances
7. Clear items billing at $0
8. Apply adjustments, credits and re-classes
9. Export invoice lines and record invoice numbers
10. Lock the month

To re-run a month, unlock it, import the corrected file (it replaces only the weeks in that file), redo any manual ledger corrections for those weeks, export again and lock.

## Billing rules

Set under **Rules and change log**:

| Charge | Formula |
|---|---|
| Overtime | OT hrs x (rate + supplement) x 1.5 x 1.45 |
| Holiday worked | regular hrs worked on the holiday x (rate + supplement) x 0.5 x 1.45, on top of the ordinary regular hours |
| Sick, vacation | hrs x rate x 1.45 |
| Budget overage | hrs over budget for the month x rate x 1.15 x 1.3, or x a flat rate |

Holidays are set under Rules > Billing rules. Dates are worked out for every year; each one is "Time and a half", "Ordinary day" or "Not decided" (bills as an ordinary day and shows as open in Month-end steps). Hours past 40 are already overtime and are not raised twice. Locking a month keeps the billing rules it was locked with.

Property terms then remove what a building does not pay for (OT-only buildings, internal properties). Salaried employees' overtime is billed as regular hours. Overtime worked across several buildings is shared between the buildings that were over budget that week. Rates and budgets changed after a month is locked do not change that month.

## Shared database and logins

On when `docs/config.js` holds a Supabase project URL and publishable key. Both are safe to publish; never add a secret or service_role key.

1. Run `database/schema.sql` in the Supabase SQL editor. It is safe to run again after an update.
2. In Authentication, turn off new sign-ups, then add a user for the first Controller.
3. Run the last line of `schema.sql` with that email.
4. Fill in `docs/config.js` and push.
5. The Controller restores a backup, then adds colleagues under **Rules and change log > Team**.

The browser has no direct access to the tables. Every read and save goes through functions that check the sign-in, the role and the month lock. Two people changing the same week at once both keep their changes.

`tests/rules.mjs` checks those rules against `tests/mock.mjs`, a local Postgres running the same schema.

## Code

When you change a file in `docs/`, raise the `?v=` number in `docs/index.html` so browsers fetch the new copy.

No build step: `docs/` is the site and the source.

- `docs/engine.js`: Timesheets parsing, overtime split and all billing maths (no UI)
- `docs/app.js`: React screens
- `docs/cloud.js`: sign-in, shared saving and conflict handling
- `docs/vendor/`: React, Lucide icons and the Supabase client
- `docs/app.css`: built from `styles.css` with Tailwind. After adding new Tailwind classes to `app.js`, run `npm install` then `npm run css`.

No scripts load from other sites.
