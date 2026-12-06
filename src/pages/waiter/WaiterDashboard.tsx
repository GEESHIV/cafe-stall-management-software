import { useEffect, useMemo, useState } from "react";
import { Plus, Receipt, Send, Wallet, Share2, Clock, CheckCircle2, ShoppingCart, Minus, Store, Bike, UtensilsCrossed, Star, Smartphone } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { useRealtimeQuery } from "@/lib/useRealtime";
import { PageHeader } from "@/components/DashboardLayout";
import { Modal } from "@/components/Modal";
import { QrCard } from "@/components/QrCard";
import { Badge, Button, EmptyState, Field, Input, Textarea, VegMark } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { ORDER_STATUS_LABEL, ORDER_STATUS_COLOR } from "@/lib/status";
import { formatMoney, computeTotals, timeAgo, elapsedMin } from "@/lib/format";
import type { MenuItem, Order, OrderItem, OrderType, MenuItemVariant } from "@/types";

interface CartEntry { item: MenuItem; variant: MenuItemVariant | null; qty: number; note: string; }
function variantPrice(item: MenuItem, variant: MenuItemVariant | null): number {
  return variant ? Number(variant.price) : Number(item.price);
}
function cartKey(itemId: string, variantLabel: string | null): string {
  return variantLabel ? `${itemId}__${variantLabel}` : itemId;
}

const ORDER_TYPE_LABEL: Record<OrderType, string> = {
  dine_in: "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
  qr: "QR Order",
};

export function WaiterTables() {
  const { restaurant } = useAuth();
  const rid = restaurant?.id;
  const currency = restaurant?.currency ?? "₹";
  const { notify } = useToast();
  const { data: orders } = useRealtimeQuery<Order>({
    table: "orders", filterColumn: "restaurant_id", filterValue: rid,
    orderBy: { column: "created_at", ascending: false },
  });
  const { data: menu } = useRealtimeQuery<MenuItem>({
    table: "menu_items", filterColumn: "restaurant_id", filterValue: rid,
    select: "*, category:categories(id,name)", orderBy: { column: "sort_order", ascending: true },
  });

  const [orderType, setOrderType] = useState<OrderType>("dine_in");
  const [tableLabel, setTableLabel] = useState("");
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [billOrder, setBillOrder] = useState<Order | null>(null);

  const activeOrders = useMemo(
    () => orders.filter((o) => ["pending", "accepted", "preparing", "ready", "served"].includes(o.status)),
    [orders]
  );

  return (
    <div>
      <PageHeader title="Take Orders" subtitle={`${activeOrders.length} active orders`}
        actions={<Button onClick={() => setShowNewOrder(true)}><Plus size={16} /> New Order</Button>} />

      {activeOrders.length === 0 ? <EmptyState icon={<Receipt size={40} />} title="No active orders" subtitle="Tap New Order to start one." /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {activeOrders.map((o) => (
            <div key={o.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm transition hover:shadow-md">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-display text-2xl font-bold text-stone-900">#{o.token_number ?? "—"}</p>
                  <p className="text-xs text-stone-500">{ORDER_TYPE_LABEL[o.order_type]}{o.customer_name ? ` · ${o.customer_name}` : ""}</p>
                </div>
                <Badge color={ORDER_STATUS_COLOR[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge>
              </div>
              <p className="mt-2 text-xs text-stone-500">{o.item_count} items · {formatMoney(o.total, currency)} · {elapsedMin(o.created_at)}m</p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setBillOrder(o)}><Receipt size={14} /> Bill</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showNewOrder && <TakeOrderModal restaurantId={rid!} currency={currency} gstPercentage={restaurant?.gst_percentage ?? 0} servicePercentage={restaurant?.service_charge_percentage ?? 0} menu={menu} orderType={orderType} tableLabel={tableLabel} onTypeChange={setOrderType} onTableLabelChange={setTableLabel} onClose={() => setShowNewOrder(false)} onSent={() => { setShowNewOrder(false); notify("Order sent to kitchen", "success"); }} />}
      {billOrder && <BillModal order={billOrder} restaurantId={rid!} currency={currency} onClose={() => setBillOrder(null)} onPaid={() => { setBillOrder(null); notify("Payment recorded", "success"); }} />}
    </div>
  );
}

function TakeOrderModal({ restaurantId, currency, gstPercentage, servicePercentage, menu, orderType, tableLabel, onTypeChange, onTableLabelChange, onClose, onSent }: {
  restaurantId: string; currency: string; gstPercentage: number; servicePercentage: number; menu: MenuItem[];
  orderType: OrderType; tableLabel: string; onTypeChange: (t: OrderType) => void; onTableLabelChange: (s: string) => void;
  onClose: () => void; onSent: () => void;
}) {
  const { notify } = useToast();
  const [cart, setCart] = useState<Record<string, CartEntry>>({});
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [instructions, setInstructions] = useState("");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sending, setSending] = useState(false);

  const categories = useMemo(() => {
    const seen = new Map<string, string>(); menu.forEach((m) => { if (m.category && !seen.has(m.category.id)) seen.set(m.category.id, m.category.name); });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [menu]);

  const filteredMenu = menu.filter((m) => m.is_available && (catFilter === "all" || m.category_id === catFilter) && m.name.toLowerCase().includes(search.toLowerCase()));
  const subtotal = Object.values(cart).reduce((s, { item, variant, qty }) => s + variantPrice(item, variant) * qty, 0);
  const totals = computeTotals(subtotal, gstPercentage, servicePercentage);
  const totalItems = Object.values(cart).reduce((s, c) => s + c.qty, 0);

  function addToCart(item: MenuItem, variant: MenuItemVariant | null) {
    setCart((c) => { const k = cartKey(item.id, variant?.label ?? null); const ex = c[k]; return { ...c, [k]: { item, variant, qty: (ex?.qty ?? 0) + 1, note: ex?.note ?? "" } }; });
  }
  function changeQty(key: string, delta: number) {
    setCart((c) => {
      const ex = c[key];
      if (!ex) return c;
      const qty = ex.qty + delta;
      if (qty <= 0) {
        const next = { ...c };
        delete next[key];
        return next;
      }
      return { ...c, [key]: { ...ex, qty } };
    });
  }
  function setNote(key: string, note: string) { setCart((c) => ({ ...c, [key]: { ...c[key], note } })); }

  async function sendToKitchen() {
    if (Object.keys(cart).length === 0) { notify("Add at least one item", "error"); return; }
    setSending(true);
    try {
      const { data: newOrder, error: ordErr } = await supabase.from("orders").insert({
        restaurant_id: restaurantId, order_type: orderType, order_channel: "waiter",
        status: "pending", customer_name: customerName.trim() || null, customer_phone: customerPhone.trim() || null,
        special_instructions: instructions.trim() || null,
        subtotal: totals.subtotal, tax_amount: totals.tax_amount, service_charge: totals.service_charge,
        total: totals.total, item_count: totalItems, payment_status: "unpaid",
      }).select("id,access_token,token_number").single();
      if (ordErr) throw ordErr;
      const newItems = Object.values(cart).map(({ item, variant, qty, note }) => ({
        order_id: newOrder.id, restaurant_id: restaurantId, menu_item_id: item.id,
        name: item.name, price: variantPrice(item, variant), quantity: qty, is_veg: item.is_veg, emoji: item.emoji,
        variant_label: variant?.label ?? null,
        special_instructions: note || null, status: "pending" as const,
      }));
      const { error: itemErr } = await supabase.from("order_items").insert(newItems);
      if (itemErr) throw itemErr;
      onSent();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Failed to send order", "error");
    } finally { setSending(false); }
  }

  return (
    <Modal open onClose={onClose} title="New Order" maxWidth="max-w-4xl">
      <div className="grid gap-5 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <div className="mb-3 grid grid-cols-3 gap-2">
            {(["dine_in", "takeaway", "delivery"] as const).map((t) => (
              <button key={t} onClick={() => onTypeChange(t)} className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium transition ${orderType === t ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-stone-200 text-stone-600 hover:bg-stone-50"}`}>
                {t === "dine_in" ? <UtensilsCrossed size={16} /> : t === "takeaway" ? <Store size={16} /> : <Bike size={16} />}
                {ORDER_TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          {orderType === "dine_in" && (
            <Field label="Table number / label (optional)">
              <Input value={tableLabel} onChange={(e) => onTableLabelChange(e.target.value)} placeholder="e.g. T5" className="mb-3" />
            </Field>
          )}
          {(orderType === "takeaway" || orderType === "delivery") && (
            <div className="mb-3 grid gap-3 sm:grid-cols-2">
              <Field label="Customer name"><Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Optional" /></Field>
              <Field label="Phone"><Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Optional" /></Field>
            </div>
          )}
          <input placeholder="Search dishes…" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3 w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200" />
          <div className="mb-3 flex flex-wrap gap-1.5">
            <button onClick={() => setCatFilter("all")} className={`rounded-full px-3 py-1 text-xs font-medium ${catFilter === "all" ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"}`}>All</button>
            {categories.map((c) => <button key={c.id} onClick={() => setCatFilter(c.id)} className={`rounded-full px-3 py-1 text-xs font-medium ${catFilter === c.id ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"}`}>{c.name}</button>)}
          </div>
          <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
            {filteredMenu.map((item) => {
              const hasVariants = item.variants && item.variants.length > 0;
              return (
                <div key={item.id} className="rounded-xl border border-stone-200 p-3">
                  <div className="flex items-center gap-3">
                    {item.image_url ? (
                      <img src={item.image_url} alt={item.name} className="h-12 w-12 shrink-0 rounded-lg object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
                    ) : null}
                    <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><VegMark isVeg={item.is_veg} /><p className="truncate text-sm font-medium text-stone-900">{item.name}</p></div>
                      <p className="text-xs text-stone-500">{hasVariants ? item.variants!.map((v) => `${v.label} ${formatMoney(Number(v.price), currency)}`).join(" · ") : formatMoney(item.price, currency)}</p>
                    </div>
                  </div>
                  {hasVariants ? (
                    <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {item.variants!.map((v) => {
                        const k = cartKey(item.id, v.label);
                        const entry = cart[k];
                        return (
                          <div key={v.label} className={`flex items-center justify-between rounded-lg border px-2 py-1.5 ${entry ? "border-emerald-300 bg-emerald-50" : "border-stone-200"}`}>
                            <div className="min-w-0"><p className="truncate text-xs font-medium text-stone-800">{v.label}</p><p className="text-[11px] text-stone-500">{formatMoney(Number(v.price), currency)}</p></div>
                            {entry ? (
                              <div className="flex items-center gap-1">
                                <button onClick={() => changeQty(k, -1)} className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-700 hover:bg-stone-200"><Minus size={12} /></button>
                                <span className="w-4 text-center text-xs font-semibold">{entry.qty}</span>
                                <button onClick={() => addToCart(item, v)} className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-700 hover:bg-emerald-200"><Plus size={12} /></button>
                              </div>
                            ) : (
                              <button onClick={() => addToCart(item, v)} className="rounded-lg bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-200">Add</button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (() => {
                    const k = item.id;
                    const entry = cart[k];
                    return entry ? (
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <button onClick={() => changeQty(k, -1)} className="rounded-lg bg-stone-100 px-2 py-1 text-stone-700 hover:bg-stone-200"><Minus size={14} /></button>
                        <span className="w-6 text-center text-sm font-semibold">{entry.qty}</span>
                        <button onClick={() => addToCart(item, null)} className="rounded-lg bg-emerald-100 px-2 py-1 text-emerald-700 hover:bg-emerald-200"><Plus size={14} /></button>
                      </div>
                    ) : <div className="mt-2 flex justify-end"><Button size="sm" variant="outline" onClick={() => addToCart(item, null)}><Plus size={14} /> Add</Button></div>;
                  })()}
                </div>
              );
            })}
          </div>
        </div>
        <div className="lg:col-span-2">
          <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4">
            <h3 className="mb-3 flex items-center gap-2 font-semibold text-stone-900"><ShoppingCart size={16} /> Cart ({totalItems})</h3>
            {Object.values(cart).length === 0 ? <p className="py-6 text-center text-sm text-stone-400">Cart is empty</p> : (
              <div className="max-h-[240px] space-y-2 overflow-y-auto">
                {Object.entries(cart).map(([key, { item, variant, qty, note }]) => (
                  <div key={key} className="rounded-lg bg-white px-3 py-2">
                    <div className="flex items-center justify-between text-sm"><span className="text-stone-900">{item.emoji} {item.name}{variant ? ` (${variant.label})` : ""} × {qty}</span><span className="font-medium text-stone-900">{formatMoney(variantPrice(item, variant) * qty, currency)}</span></div>
                    <input value={note} onChange={(e) => setNote(key, e.target.value)} placeholder="Special instruction…" className="mt-1.5 w-full rounded-md border border-stone-200 px-2 py-1 text-xs outline-none focus:border-emerald-400" />
                  </div>
                ))}
              </div>
            )}
            <Field label="Order note (whole order)"><Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} placeholder="e.g. Make it less spicy" className="mt-3" /></Field>
            <div className="mt-3 space-y-1 border-t border-stone-200 pt-3 text-sm">
              <div className="flex justify-between"><span className="text-stone-500">Subtotal</span><span>{formatMoney(totals.subtotal, currency)}</span></div>
              <div className="flex justify-between"><span className="text-stone-500">Tax ({gstPercentage}%)</span><span>{formatMoney(totals.tax_amount, currency)}</span></div>
              <div className="flex justify-between"><span className="text-stone-500">Service ({servicePercentage}%)</span><span>{formatMoney(totals.service_charge, currency)}</span></div>
              <div className="flex justify-between border-t border-stone-200 pt-1 font-bold text-stone-900"><span>Total</span><span>{formatMoney(totals.total, currency)}</span></div>
            </div>
            <Button onClick={sendToKitchen} disabled={sending || Object.keys(cart).length === 0} className="mt-3 w-full"><Send size={16} /> {sending ? "Sending…" : "Send to Kitchen"}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function upiUri(upiId: string, upiName: string | null, amount: number, note: string): string {
  const params = new URLSearchParams({
    pa: upiId,
    am: amount.toFixed(2),
    cu: "INR",
    tn: note,
  });
  if (upiName) params.set("pn", upiName);
  return `upi://pay?${params.toString()}`;
}

export function BillModal({ order, restaurantId, currency, onClose, onPaid }: {
  order: Order; restaurantId: string; currency: string; onClose: () => void; onPaid: () => void;
}) {
  const { restaurant } = useAuth();
  const { notify } = useToast();
  const [items, setItems] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [method, setMethod] = useState<"cash" | "upi" | "card">(restaurant?.upi_id ? "upi" : "cash");
  const [paying, setPaying] = useState(false);
  const [paidDone, setPaidDone] = useState(order.payment_status === "paid");

  useEffect(() => {
    supabase.from("order_items").select("*").eq("order_id", order.id).order("created_at", { ascending: true }).then(({ data }) => { setItems((data as OrderItem[]) ?? []); setLoading(false); });
  }, [order.id]);

  async function recordPayment() {
    setPaying(true);
    const { error: payErr } = await supabase.from("payments").insert({ order_id: order.id, restaurant_id: restaurantId, amount: order.total, method });
    if (payErr) { setPaying(false); notify(payErr.message, "error"); return; }
    const { error: ordErr } = await supabase.from("orders").update({ payment_status: "paid", payment_method: method, status: "completed" }).eq("id", order.id);
    if (ordErr) { setPaying(false); notify(ordErr.message, "error"); return; }
    setPaying(false);
    if (restaurant?.google_review_url) {
      setPaidDone(true);
    } else {
      onPaid();
    }
  }

  function shareWhatsApp() {
    const lines = items.map((it) => `• ${it.emoji} ${it.name}${it.variant_label ? ` (${it.variant_label})` : ""} ×${it.quantity} = ${formatMoney(it.price * it.quantity, currency)}`);
    const msg = `*Bill — Token #${order.token_number ?? "-"}*\n\n${lines.join("\n")}\n\nSubtotal: ${formatMoney(order.subtotal, currency)}\nTax: ${formatMoney(order.tax_amount, currency)}\nService: ${formatMoney(order.service_charge, currency)}\n*Total: ${formatMoney(order.total, currency)}*\n\nTrack your order: ${window.location.origin}/track/${order.id}/${order.access_token}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
  }

  if (loading) return <Modal open onClose={onClose} title="Bill"><p className="text-sm text-stone-400">Loading…</p></Modal>;

  return (
    <Modal open onClose={onClose} title={`Bill — Token #${order.token_number ?? "-"}`} maxWidth="max-w-md">
      <div className="space-y-4">
        <div className="rounded-xl border-2 border-dashed border-stone-300 p-4">
          <div className="mb-3 text-center">
            <p className="font-display text-lg font-bold text-stone-900">Token #{order.token_number ?? "-"}</p>
            <p className="text-xs text-stone-500">{new Date(order.created_at).toLocaleString("en-IN")} · {ORDER_TYPE_LABEL[order.order_type]}</p>
          </div>
          <div className="divide-y divide-stone-100">
            {items.map((it) => (
              <div key={it.id} className="flex items-center justify-between py-2 text-sm">
                <div className="flex items-center gap-2"><span>{it.emoji}</span><div><p className="text-stone-900">{it.name}{it.variant_label ? <span className="text-stone-500"> ({it.variant_label})</span> : null}</p><p className="text-xs text-stone-500">{it.quantity} × {formatMoney(it.price, currency)}</p></div></div>
                <span className="font-medium text-stone-900">{formatMoney(it.price * it.quantity, currency)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-1 border-t border-stone-300 pt-3 text-sm">
            <div className="flex justify-between"><span className="text-stone-500">Subtotal</span><span>{formatMoney(order.subtotal, currency)}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">GST</span><span>{formatMoney(order.tax_amount, currency)}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">Service</span><span>{formatMoney(order.service_charge, currency)}</span></div>
            <div className="flex justify-between border-t border-stone-300 pt-1 text-base font-bold text-stone-900"><span>Total</span><span>{formatMoney(order.total, currency)}</span></div>
          </div>
        </div>
        {paidDone ? (
          restaurant?.google_review_url ? (
            <div className="flex flex-col items-center gap-3">
              <div className="flex items-center gap-2 self-stretch rounded-xl bg-emerald-50 py-3 text-emerald-700 justify-center"><CheckCircle2 size={20} /> Paid via {order.payment_method ?? method}</div>
              <div className="flex items-center gap-2 text-sm font-medium text-stone-700"><Star size={16} className="text-amber-500" /> Ask the customer to rate us</div>
              <QrCard url={restaurant.google_review_url} title="Review us on Google" subtitle="Scan to rate your experience" />
              <Button onClick={onPaid} className="w-full">Done</Button>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-emerald-50 py-3 text-emerald-700"><CheckCircle2 size={20} /> Paid via {order.payment_method ?? method}</div>
          )
        ) : (
          <>
            <Field label="Payment method">
              <div className="grid grid-cols-3 gap-2">
                {(["cash", "upi", "card"] as const).map((m) => (
                  <button key={m} onClick={() => setMethod(m)} className={`rounded-xl border px-3 py-2.5 text-sm font-medium capitalize transition ${method === m ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-stone-200 text-stone-600 hover:bg-stone-50"}`}>{m}</button>
                ))}
              </div>
            </Field>
            {method === "upi" && restaurant?.upi_id && (
              <div className="flex flex-col items-center gap-2 rounded-xl bg-stone-50 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-stone-700"><Smartphone size={16} className="text-emerald-600" /> Customer scans to pay {formatMoney(order.total, currency)}</div>
                <QrCard url={upiUri(restaurant.upi_id, restaurant.upi_name, order.total, `Token #${order.token_number ?? "-"}`)} title={`Pay ${formatMoney(order.total, currency)}`} subtitle={`${restaurant.upi_name ?? restaurant.name} · ${restaurant.upi_id}`} />
              </div>
            )}
            {method === "upi" && !restaurant?.upi_id && (
              <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-700">No UPI ID set. Add one in Settings so customers get a payment QR.</p>
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={shareWhatsApp} className="flex-1"><Share2 size={16} /> WhatsApp</Button>
              <Button onClick={recordPayment} disabled={paying} className="flex-1"><Wallet size={16} /> {paying ? "Recording…" : "Record Payment"}</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function WaiterBills() {
  const { restaurant } = useAuth();
  const rid = restaurant?.id;
  const currency = restaurant?.currency ?? "₹";
  const { notify } = useToast();
  const { data: orders } = useRealtimeQuery<Order>({
    table: "orders", filterColumn: "restaurant_id", filterValue: rid,
    orderBy: { column: "created_at", ascending: false },
  });
  const [billOrder, setBillOrder] = useState<Order | null>(null);
  const unpaid = orders.filter((o) => o.payment_status === "unpaid" && o.status !== "cancelled");
  const paid = orders.filter((o) => o.payment_status === "paid");

  return (
    <div>
      <PageHeader title="Bills & Payments" subtitle={`${unpaid.length} pending, ${paid.length} paid`} />
      <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-stone-900"><Clock size={18} className="text-amber-500" /> Pending Bills</h2>
      {unpaid.length === 0 ? <EmptyState icon={<Receipt size={40} />} title="No pending bills" subtitle="All bills are settled." /> : (
        <div className="mb-8 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {unpaid.map((o) => (
            <button key={o.id} onClick={() => setBillOrder(o)} className="text-left rounded-2xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm transition hover:shadow-md">
              <div className="flex items-center justify-between"><p className="font-display text-xl font-bold text-stone-900">#{o.token_number ?? "—"}</p><Badge color={ORDER_STATUS_COLOR[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge></div>
              <p className="mt-1 text-xs text-stone-500">{ORDER_TYPE_LABEL[o.order_type]}{o.customer_name ? ` · ${o.customer_name}` : ""} · {timeAgo(o.created_at)}</p>
              <p className="mt-2 font-display text-xl font-bold text-stone-900">{formatMoney(o.total, currency)}</p>
            </button>
          ))}
        </div>
      )}
      <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-stone-900"><CheckCircle2 size={18} className="text-emerald-500" /> Paid Bills</h2>
      {paid.length === 0 ? <EmptyState icon={<CheckCircle2 size={40} />} title="No paid bills yet" /> : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {paid.slice(0, 12).map((o) => (
            <button key={o.id} onClick={() => setBillOrder(o)} className="text-left rounded-2xl border border-stone-200 bg-white p-4 shadow-sm transition hover:shadow-md">
              <div className="flex items-center justify-between"><p className="font-display text-xl font-bold text-stone-900">#{o.token_number ?? "—"}</p><Badge color="green">Paid · {o.payment_method}</Badge></div>
              <p className="mt-1 text-xs text-stone-500">{ORDER_TYPE_LABEL[o.order_type]} · {timeAgo(o.created_at)}</p>
              <p className="mt-2 font-display text-xl font-bold text-stone-900">{formatMoney(o.total, currency)}</p>
            </button>
          ))}
        </div>
      )}
      {billOrder && <BillModal order={billOrder} restaurantId={rid!} currency={currency} onClose={() => setBillOrder(null)} onPaid={() => { setBillOrder(null); notify("Payment recorded", "success"); }} />}
    </div>
  );
}
