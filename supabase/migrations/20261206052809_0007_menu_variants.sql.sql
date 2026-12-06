/*
# Portion variants (Small/Medium/Large, Half/Full) with per-variant prices

## Purpose
Let owners define multiple portion sizes per menu item, each with its own price
(e.g. Butter Chicken — Half ₹180, Full ₹320; or Pizza — Small ₹199, Medium ₹349,
Large ₹499). Customers only see and pick from the prices the owner set.

## 1. Modified table: `menu_items`
- `variants` (jsonb, nullable): array of { label: string, price: number }.
  NULL/empty = single-price item, use the base `price` column.

## 2. Modified table: `order_items`
- `variant_label` (text, nullable): the chosen portion label recorded on each
  ordered line ("Half", "Medium", etc.) so kitchen and bills show it.

## 3. Security
- No policy changes: columns ride existing menu_items / order_items RLS.
- Variants are stored as JSON validated in the app; database accepts any jsonb
  so no new functions needed.
*/

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS variants jsonb;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS variant_label text;
