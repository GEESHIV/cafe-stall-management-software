/*
# Customer tracking RPC v2 + realtime for orders

## Purpose
Give anonymous customers full realtime visibility of their order: status
(pending/accepted/preparing/ready/served/completed), per-item kitchen progress,
and their daily token number.

## 1. Function change
- `get_order_for_customer(p_order_id, p_token)` — dropped and recreated to add:
  - `token_number` (int) and `item_count` in the output
  - `items` (json): array of { name, quantity, emoji, price, status } so the
    tracking page shows live per-item progress from one call.
  Still SECURITY DEFINER, still matched on order id + secret access_token.
  DROP + CREATE requires re-granting EXECUTE (done below).

## 2. Realtime
- Adds `orders` and `order_items` to the supabase_realtime publication
  (idempotent: checks pg_publication_tables first).

## 3. Security
- EXECUTE re-granted: anon + authenticated (same as before).
- Realtime publication does not bypass RLS: subscribers still only receive
  events for rows their policies allow. Customers don't subscribe to orders
  directly — they refetch via the RPC — so no data leaks.
*/

DROP FUNCTION IF EXISTS get_order_for_customer(uuid, uuid);

CREATE FUNCTION get_order_for_customer(p_order_id uuid, p_token uuid)
RETURNS TABLE (
  id uuid,
  restaurant_id uuid,
  status text,
  order_type text,
  order_channel text,
  customer_name text,
  token_number int,
  item_count int,
  subtotal numeric,
  tax_amount numeric,
  service_charge numeric,
  total numeric,
  payment_status text,
  payment_method text,
  created_at timestamptz,
  updated_at timestamptz,
  restaurant_name text,
  items json
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.id, o.restaurant_id, o.status, o.order_type, o.order_channel,
         o.customer_name, o.token_number, o.item_count, o.subtotal,
         o.tax_amount, o.service_charge, o.total,
         o.payment_status, o.payment_method, o.created_at, o.updated_at,
         r.name AS restaurant_name,
         COALESCE((
           SELECT json_agg(
             json_build_object('name', oi.name,
                               'quantity', oi.quantity,
                               'emoji', oi.emoji,
                               'price', oi.price,
                               'status', oi.status)
             ORDER BY oi.created_at
           )
           FROM order_items oi
           WHERE oi.order_id = o.id
         ), '[]'::json)
  FROM orders o
  JOIN restaurants r ON r.id = o.restaurant_id
  WHERE o.id = p_order_id
    AND o.access_token = p_token;
$$;

REVOKE EXECUTE ON FUNCTION get_order_for_customer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_order_for_customer(uuid, uuid) TO anon, authenticated;

-- Realtime for orders and order_items (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE orders;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'order_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE order_items;
  END IF;
END $$;
