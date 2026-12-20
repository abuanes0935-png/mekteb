# Automatic reports access and scope review

Reviewed on 2026-12-19 against `server.ts`, `src/shared/roles.ts`, and `src/pages/ReportsPage.tsx`.

## Access matrix

| Active role | Automatic report access | Student scope | Payroll adjustments |
| --- | --- | --- | --- |
| Owner / admin | Full report | All students and groups | All adjustments |
| Supervisor | Own-group report | Students in groups where `supervisor_id` matches the signed-in account | Own adjustments only |
| Finance | Bonus/penalty report | No student/group records | All adjustments |
| Operator, media officer, QA, Ustaz, student | Denied (403) | None | None |

The server enforces this matrix using the authenticated account and active role. The active role is checked against the account's assigned roles by session middleware; a client-supplied role cannot grant itself access.

## Verified report semantics

- Date inputs are validated as real `YYYY-MM-DD` business dates in `Africa/Addis_Ababa`; reversed ranges and ranges longer than 366 days are rejected.
- New registrations, registration source/staff breakdowns, left-student counts, and adjustment totals are date-filtered.
- Active and pending student totals are current status snapshots across the scoped student population, not counts limited to the selected date range. The same applies to the active/pending columns in the group table.
- Supervisor student records are scoped to groups they supervise. Finance receives no student records through this endpoint.
- CSV export contains group, registration-by-staff, and source breakdowns. It does not export the adjustment table or individual student details.
- The UI's drill-down for adjustments filters the already-scoped adjustment payload by staff member. The student drill-down uses the server-scoped student payload.

## Gaps / follow-up

1. The report UI presents one date range above metrics whose semantics differ: some are period activity and active/pending are current snapshots. The labels should make this distinction explicit to avoid interpreting active/pending as period totals.
2. The report page contains an Ustaz activity note, but this endpoint does not return Ustaz teaching/activity metrics. Ustaz roles are not permitted to access this report. A separate, explicitly scoped Ustaz activity report would be required rather than implying these figures are included here.
3. There are no focused automated tests for `GET /api/reports` in the repository search performed for this review. Add server-level tests for role scope, timezone boundaries, invalid ranges, and the finance-only response before extending the endpoint.
4. Supervisor access includes student contact fields in the scoped `students` payload for drill-down display. This is group-scoped, but should be reviewed against the academy's data-minimization policy before adding broader exports or cross-group reports.

## Conclusion

No role-escalation path was identified in the reviewed report flow. The main correctness risk is ambiguity between period-based activity and current-state totals, while the main product gap is the absence of a dedicated Ustaz activity report. No production data was accessed or changed.
