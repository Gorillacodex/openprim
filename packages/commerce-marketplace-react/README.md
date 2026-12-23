# Marketplace React bindings

More on the package page: [openprim.net/packages/commerce-marketplace-react](https://openprim.net/packages/commerce-marketplace-react)

## Seller settlement workspace

The optional `@openprim/commerce-marketplace-react/settlement` exports a headless
SellerSettlementProvider, useSellerSettlement and reviveSellerWorkspace. The legacy root
marketplace/catalog hooks remain unchanged.

Supply the authenticated display user, stable scope key and a client whose read and named
mutation methods call your authenticated server routes. Each response is a bounded native
workspace composed from getSellerProfile, getSellerBalances, listSellerEarnings,
listSellerPayouts and getSellerDestinations. After apply/shipping/payout/maturity operations,
the server returns refreshed first-page native data. It never calculates a separate balance.

A validated SSR seed renders without a mount request. Explicit refresh supports native page
cursors. Account changes remount immediately; retired clients cannot apply their replies.
Only one request is in flight. Any failed mutation requires an actual read before another
mutation. Original application and payout operation IDs remain caller-supplied and must be
reused on retry. No optimistic approval, account movement, paid state or automatic provider
retry exists in the binding.

The workspace preserves exact bigint values and native date/owner/source fields. It never
sums currencies or displays a frozen account as a fabricated zero balance. Render the actual
account status separately and use existing money formatters. Seller source and payout rows
must match the original authenticated seller; missing or inconsistent wire fields are typed
safe errors, not defaults. No raw transport/credential message is retained for display.

Use shared accessible form controls and live status/error regions. Disable action buttons
while busy or needsRefresh, and render seller/account restrictions from server data. Server
routes still enforce every role, source and amount check. The browser client has no method
for verified destination records, payout approval, send or paid provider evidence. Those
belong to actual provider/admin integrations, not user-controlled form flags.
