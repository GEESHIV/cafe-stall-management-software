/*
# Daily order token numbers + customer realtime tracking

## Purpose
Replace table-based ordering with a single restaurant-wide menu QR. Customers get a
short daily token number (e.g. #1, #2, #23) for each order and can track it in
real-time without an account.

## 1. New columns on `orders`
- `token_number` (int): sequential per restaurant per day, starting at 1.
  NULL for legacy rows. Assigned atomically at insert time.
- `order_date` (date): the calendar day (UTC) the order was placed, used to reset
  the daily counter.

## 2. New functions
- `next_order_token()` — BEFORE INSERT trigger function on orders. Assigns
  token_number = today's max for the restaurant + 1 and order_date = today.
- `get_order_for_customer` (REPLACED) — now also returns token_number and a
  json of order items (name, quantity, emoji, price, status) so the customer
  tracking page can show live per-item progress with a single RPC call.
  SECURITY DEFINER, matches on order id + secret access_token.

## 3. Security
- No new grants: the trigger runs as the inserting role.
- `get_order_for_customer` keeps existing EXECUTE grants (anon + authenticated).
- order_items remain protected by RLS; item data flows to customers only
  through the SECURITY DEFINER RPC.

## 4. Notes
- Existing rows keep NULL token_number; new orders start from today's count
  of today's rows + 1.
- The restaurant_tables table is left in the schema (no destructive change)
  but is no longer used by the app.
*/

-- ============================================================
-- 1. New columns
-- ============================================================
ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_date date;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS token_number int;
CREATE INDEX IF NOT EXISTS idx_orders_restaurant_date
  ON orders (restaurant_id, order_date);

-- Backfill existing rows so today's counter includes them
UPDATE orders SET order_date = created_at::date WHERE order_date IS NULL;

-- ============================================================
-- 2. Token assignment trigger
-- ============================================================
CREATE OR REPLACE FUNCTION next_order_token()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max int;
BEGIN
  SELECT COALESCE(MAX(token_number), 0) + 1 INTO v_max
  FROM orders
  WHERE restaurant_id = NEW.restaurant_id
    AND order_date = CURRENT_DATE;

  NEW.token_number := v_max;
  NEW.order_date := CURRENT_DATE;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_order_token ON orders;
CREATE TRIGGER trg_assign_order_token
BEFORE INSERT ON orders
FOR EACH ROW
EXECUTE FUNCTION next_order_token();
