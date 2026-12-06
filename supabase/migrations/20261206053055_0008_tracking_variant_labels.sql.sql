/*
# Include variant label in customer tracking items

## Purpose
The get_order_for_customer RPC's items json now includes variant_label so the
customer tracking page shows "Half", "Full", "Medium" etc. next to each item.
Also speeds up realtime refetch: item changes for a single order no longer
require a full refetch on the client (the json is returned by the RPC).

## 1. Function change
- `get_order_for_customer` — recreated; items json now includes variant_label.
- DROP + CREATE requires re-granting EXECUTE (done below).

## 2. Security
- Unchanged: SECURITY DEFINER, matched on order id + secret access_token,
  EXECUTE for anon + authenticated only.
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
                               'status', oi.status,
                               'variant_label', oi.variant_label)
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
