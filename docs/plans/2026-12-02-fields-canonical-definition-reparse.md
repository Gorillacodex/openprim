# Canonical field definition verification

1. Keep request graph validation intact. Remove generated undefined optional properties when freezing normalized field settings, field wrappers, and groups.
2. Reparse normalized nested definitions with omitted text, repeater, flexible, and wrapper options and verify their previous canonical hash. Verify rejection of invalid nested required settings and explicit undefined input.
3. Run a real PostgreSQL and D1 definitions preview using a complete builder draft with omitted optional settings.
