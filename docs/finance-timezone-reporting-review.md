# Finance Timezone and Reporting Review

Status: partial application on the review branch. General reports and the finance transaction ledger now group timestamps by `Africa/Addis_Ababa`. The timezone is still fixed in code rather than centrally configurable. No database migration or production deployment was performed.

## 1. Findings from current branch

- The finance overview derives the current payroll month using an explicit `Africa/Addis_Ababa` timezone helper.
- The finance transaction endpoint validates date filters as real `YYYY-MM-DD` calendar dates and now groups ledger timestamps using the `Africa/Addis_Ababa` business date. A malformed date-validation pattern was corrected as part of this change.
- Manual finance transaction dates are stored at a fixed midday UTC timestamp. This avoids some midnight boundary shifts, but it is not a general timezone model.
- The general reports endpoint defaults its date range using UTC calendar dates and compares the date prefix of stored timestamps.
- The reports page also initializes its date inputs using UTC dates.
- Other date-only business fields (for example payroll month and student start date) are not timestamps and should remain date-only values; they should not be converted through UTC instants.

## 2. Recommended organization-time model

- Store instants (created, approved, received, posted timestamps) as UTC timestamps.
- Store business dates (payroll month, tuition covered month, report from/to, effective-from date) as validated date-only values in `YYYY-MM-DD` format.
- Set the organization's IANA timezone explicitly in configuration, initially `Africa/Addis_Ababa`.
- Use the same organization timezone on the server and client for default report dates and calendar boundaries.
- Do not rely on the browser/device timezone for organization-wide finance reports.
- Do not hard-code a fixed UTC offset. IANA timezone rules must determine offsets.

## 3. Report filtering rules

For a user-selected inclusive date range:

1. Interpret `from` as the start of that calendar date in the configured organization timezone.
2. Interpret `to` as the start of the following calendar date in that timezone, exclusive.
3. Query timestamped records using `occurred_at >= fromStart` and `occurred_at < dayAfterToStart`.
4. Calculate the next local calendar date using calendar arithmetic in the organization's timezone, not by adding a fixed 24-hour duration to a UTC instant.
5. Keep date-only records compared as date strings after strict calendar-date validation.

This prevents records near midnight from being assigned to the wrong organization business day and remains correct if the organization later changes to a timezone with daylight-saving transitions.

## 4. Safe implementation stages

1. Add a single server-side organization timezone configuration with validation against supported IANA timezone identifiers; default to `Africa/Addis_Ababa`.
2. Add shared, tested helpers for local calendar date formatting and conversion of inclusive local date ranges to UTC instants.
3. Update general report default dates and date-range filtering to use the organization timezone.
4. Review finance transaction filtering and receipt display so date-only inputs are interpreted consistently.
5. Keep the existing stored UTC timestamps and date-only business fields unchanged; do not bulk-shift historical records.
6. Test dates around local midnight, month/year boundaries, leap days, invalid dates, and daylight-saving transitions for any future timezone.
7. Release only after report totals reconcile against the existing ledger for representative date ranges.

## 5. Acceptance tests

- A transaction just before local midnight belongs to the preceding Addis Ababa business date.
- A transaction just after local midnight belongs to the new Addis Ababa business date.
- Inclusive report end dates include all transactions during that local calendar day.
- A range spanning the end of a month or year includes the correct records.
- Payroll month selection is based on the configured organization calendar month.
- Changing the browser timezone does not change organization-wide finance report results.
- Existing ETB ledger totals remain identical when filtering the same intended business-date range.

## 6. Release boundaries

This includes code changes on the review branch. No live-site test, database migration, historical timestamp rewrite, production deployment, or merge was performed. Automated validation for the latest commit has not yet been reported.
