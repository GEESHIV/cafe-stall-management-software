CREATE OR REPLACE FUNCTION append_customer_order_items(
  p_order_id uuid,
  p_token uuid,
  p_items jsonb,
  p_special_instructions text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order orders%ROWTYPE;
  v_restaurant restaurants%ROWTYPE;
  v_menu_item menu_items%ROWTYPE;
  v_line jsonb;
  v_menu_item_id uuid;
  v_variant_label text;
  v_quantity integer;
  v_price numeric;
  v_added_subtotal numeric := 0;
  v_added_count integer := 0;
  v_new_subtotal numeric;
  v_tax_amount numeric;
  v_service_charge numeric;
  v_item_instructions text;
  v_additional_instructions text;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Order items must be provided as a list';
  END IF;
  IF jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'Add between 1 and 100 items';
  END IF;

  SELECT * INTO v_order
  FROM orders
  WHERE id = p_order_id AND access_token = p_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.order_channel NOT IN ('qr', 'online') THEN
    RAISE EXCEPTION 'Items can only be added to customer orders';
  END IF;
  IF v_order.payment_status <> 'unpaid'
     OR v_order.status IN ('served', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'This order is closed; please start a new order';
  END IF;

  SELECT * INTO v_restaurant
  FROM restaurants
  WHERE id = v_order.restaurant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant not found';
  END IF;

  FOR v_line IN
    SELECT value FROM jsonb_array_elements(p_items) AS items(value)
  LOOP
    v_menu_item_id := NULLIF(v_line ->> 'menu_item_id', '')::uuid;
    v_quantity := NULLIF(v_line ->> 'quantity', '')::integer;
    v_variant_label := NULLIF(BTRIM(v_line ->> 'variant_label'), '');
    v_item_instructions := NULLIF(BTRIM(v_line ->> 'special_instructions'), '');

    IF v_menu_item_id IS NULL OR v_quantity IS NULL OR v_quantity < 1 OR v_quantity > 99 THEN
      RAISE EXCEPTION 'Invalid menu item or quantity';
    END IF;

    SELECT * INTO v_menu_item
    FROM menu_items
    WHERE id = v_menu_item_id
      AND restaurant_id = v_order.restaurant_id
      AND is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'A selected menu item is unavailable';
    END IF;

    IF v_variant_label IS NULL THEN
      v_price := v_menu_item.price;
    ELSE
      v_price := NULL;
      SELECT (variant.value ->> 'price')::numeric INTO v_price
      FROM jsonb_array_elements(COALESCE(v_menu_item.variants, '[]'::jsonb)) AS variant(value)
      WHERE variant.value ->> 'label' = v_variant_label
      LIMIT 1;

      IF NOT FOUND OR v_price IS NULL THEN
        RAISE EXCEPTION 'A selected menu portion is unavailable';
      END IF;
    END IF;

    INSERT INTO order_items (
      order_id, restaurant_id, menu_item_id, name, price, quantity,
      is_veg, emoji, variant_label, special_instructions, status
    ) VALUES (
      v_order.id, v_order.restaurant_id, v_menu_item.id, v_menu_item.name,
      v_price, v_quantity, v_menu_item.is_veg, v_menu_item.emoji,
      v_variant_label, v_item_instructions, 'pending'
    );

    v_added_subtotal := v_added_subtotal + (v_price * v_quantity);
    v_added_count := v_added_count + v_quantity;
  END LOOP;

  v_new_subtotal := ROUND(v_order.subtotal + v_added_subtotal, 2);
  v_tax_amount := CASE
    WHEN v_restaurant.gst_enabled
      THEN ROUND(v_new_subtotal * v_restaurant.gst_percentage / 100, 2)
    ELSE 0
  END;
  v_service_charge := ROUND(v_new_subtotal * v_restaurant.service_charge_percentage / 100, 2);
  v_additional_instructions := NULLIF(BTRIM(p_special_instructions), '');

  UPDATE orders
  SET subtotal = v_new_subtotal,
      tax_amount = v_tax_amount,
      service_charge = v_service_charge,
      total = v_new_subtotal + v_tax_amount + v_service_charge,
      item_count = v_order.item_count + v_added_count,
      status = CASE WHEN v_order.status = 'ready' THEN 'preparing' ELSE v_order.status END,
      ready_at = CASE WHEN v_order.status = 'ready' THEN NULL ELSE v_order.ready_at END,
      special_instructions = CASE
        WHEN v_additional_instructions IS NULL THEN v_order.special_instructions
        WHEN NULLIF(BTRIM(v_order.special_instructions), '') IS NULL
          THEN 'Add-on: ' || v_additional_instructions
        ELSE v_order.special_instructions || E'\nAdd-on: ' || v_additional_instructions
      END,
      updated_at = now()
  WHERE id = v_order.id;
END;
$$;

REVOKE ALL ON FUNCTION append_customer_order_items(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION append_customer_order_items(uuid, uuid, jsonb, text) TO anon, authenticated;
