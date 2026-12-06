# Project memory

## Product intent & audience

- Restaurant POS + QR ordering app: single QR menu (no per-table QRs); customers scan, pick Dine-in / Takeaway / Delivery, order, track, and pay.
- Roles: owner (settings, overview), kitchen (live ticket board), waiter/cashier (active orders, billing, payment recording), customer (ordering + realtime tracking).
- Orders get daily-reset auto token numbers (#1, #2…) shown across kitchen tickets, bills, waiter screens, orders list, and customer tracking.

## Brand personality & voice

- Friendly, customer-service oriented; post-payment flow nudges Google reviews ("Review us on Google").

## Visual design & UX direction

- JSX + Tailwind + lucide-react icons (per `.bolt/prompt` conventions).
- Customer tracking: 5-step progress bar (Received → Accepted → Preparing → Ready → Served) with live per-item status; short-interval fallback polling to avoid stale views.
- Bill flow: UPI QR pre-filled with UPI ID, payee name, amount, token when cashier selects UPI; after payment recorded, screen auto-shows a Google review QR.
- Owner Settings includes printable single menu QR, UPI ID + payee name fields, Google review URL field.

## Decisions, constraints & rationale

- Replaced per-table QRs with one restaurant-wide QR to simplify printing/maintenance; old per-table pages/files removed and routes consolidated in `src/App.tsx`.
- Token numbers assigned by database, resetting daily.
- Realtime updates across kitchen, waiter, and owner screens; customer page uses realtime + polling fallback.
- Build and typecheck pass cleanly after removal of legacy table-importing files.

## Open questions & assumptions

- Old printed per-table QR codes won't work; owner must reprint the new single QR.
- Google review URL is owner-provided; format not validated beyond being a URL field.
- UPI QR uses standard UPI intent format (upi://) — compatibility with all UPI apps assumed.