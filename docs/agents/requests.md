# Track 1 handoffs for migration 096

- Agent 10, check the GET handler in app/api/standards/obligations/route.ts. Preserve the payment state for fines on cases the officer can see. Verify the case, organization, member and fine association before returning just the related payment status and amounts. Add an isolation test.
- Agent 04, switch Dues to the masked charge view and gate parent links and chapter totals by permission.
- Agent 14, hide chapter totals when a complete read is unavailable, keep health history writes on the server and align settings editing with the permission checks.

## Permission handoffs for Agent 03

Use the published interfaces once foundation-ready.md lands. Keep existing privacy and approval rules.

- Agent 01, route permission checks in lib/api/org-route.ts through the shared server permission resolver so assigned seats count.
- Agent 08, check event-specific grants in the scan, door and incident routes after resolving the event. Keep grants limited to the designated event and time.
- Agent 11, use manage_housing for room creation and editing in components/housing/housing-client.tsx. Preserve separate assignment, maintenance and rent permissions.
- Agent 12, use manage_tryouts in app/api/sports/tryouts for writes and enforce the read policy on the server.
- Agent 14, use manage_org_settings in the settings profile. Check invite and reimbursement limits independently.
