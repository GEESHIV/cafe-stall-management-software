/*
# UPI payment details + Google review link for restaurants

## Purpose
Let owners configure UPI payment collection and a Google review link.
After the cashier records a payment, the bill screen shows:
- a UPI QR code (pre-filled with payee, amount) the customer scans to pay
- a Google review QR code so the customer can rate the restaurant

## 1. Modified table: `restaurants`
- `upi_id` (text, nullable): the restaurant's UPI ID / VPA, e.g. restaurant@upi
- `upi_name` (text, nullable): payee name shown in the customer's UPI app
- `google_review_url` (text, nullable): the restaurant's Google review page URL
  (e.g. https://g.page/r/.../review or a Google Maps link)

## 2. Security
- No new policies or grants. The columns ride on the existing RLS:
  public read (anon needs them? No — UPI id is a payment address meant to be
  shared with customers, and it is required to render the payment QR; review
  URL likewise. This is intentional public data, same as restaurant name),
  owner-only write via owner_update_restaurant.
*/

ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS upi_id text;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS upi_name text;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS google_review_url text;
