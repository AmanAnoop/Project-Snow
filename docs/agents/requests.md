# Track 1 handoffs for migration 096

- Agent 10, check the GET handler in app/api/standards/obligations/route.ts. Preserve the payment state for fines on cases the officer can see. Verify the case, organization, member and fine association before returning just the related payment status and amounts. Add an isolation test.
- Agent 04, switch Dues to the masked charge view and gate parent links and chapter totals by permission.
- Agent 14, hide chapter totals when a complete read is unavailable, keep health history writes on the server and align settings editing with the permission checks.
