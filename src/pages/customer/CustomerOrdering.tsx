import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ShoppingCart, Plus, Minus, ArrowLeft, Store, Bike, UtensilsCrossed, Phone, MapPin, User, CheckCircle2, Clock, Flame, ChefHat, Receipt, Search, QrCode, Home, Utensils } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Badge, Button, Field, Input, Textarea, VegMark, EmptyState } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { computeTotals, formatMoney, timeAgo } from "@/lib/format";
import { ORDER_STATUS_LABEL } from "@/lib/status";
import type { MenuItem, Category, Restaurant, OrderType, MenuItemVariant } from "@/types";

interface CartEntry { item: MenuItem; variant: MenuItemVariant | null; qty: number; note: string; }
function variantPrice(item: MenuItem, variant: MenuItemVariant | null): number {
  return variant ? Number(variant.price) : Number(item.price);
}
function cartKey(itemId: string, variantLabel: string | null): string {
  return variantLabel ? `${itemId}__${variantLabel}` : itemId;
}

const MODES: { value: OrderType; label: string; icon: typeof Store }[] = [
  { value: "dine_in", label: "Dine-in", icon: UtensilsCrossed },
  { value: "takeaway", label: "Takeaway", icon: Store },
  { value: "delivery", label: "Delivery", icon: Bike },
];

export function CustomerOrdering() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const addToOrderId = searchParams.get("addToOrder");
  const addToOrderToken = searchParams.get("addToToken");
  const requestedOrderType = searchParams.get("type");
  const addToExistingOrder = Boolean(addToOrderId || addToOrderToken);
  const { notify } = useToast();
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const lastMenuError = useRef<string | null>(null);
  const [cart, setCart] = useState<Record<string, CartEntry>>({});
  const [catFilter, setCatFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<OrderType>(
    MODES.find((option) => option.value === requestedOrderType)?.value ?? "dine_in"
  );
  const [tableLabel, setTableLabel] = useState("");
  const [customer, setCustomer] = useState({ name: "", phone: "", address: "" });
  const [instructions, setInstructions] = useState("");
  const [placing, setPlacing] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setRestaurant(null);
    (async () => {
      const { data: rest, error } = await supabase.from("restaurants").select("*").eq("slug", slug).maybeSingle();
      if (!active) return;
      if (error) {
        notify(error.message, "error");
        setLoading(false);
        return;
      }
      if (!rest) { setLoading(false); return; }
      setRestaurant(rest as Restaurant);
    })();
    return () => { active = false; };
  }, [slug, notify]);

  useEffect(() => {
    if (!restaurant?.id) return;
    let active = true;
    const refreshMenu = async () => {
      const [{ data: cats, error: categoriesError }, { data: items, error: itemsError }] = await Promise.all([
        supabase.from("categories").select("*").eq("restaurant_id", restaurant.id).order("sort_order", { ascending: true }),
        supabase.from("menu_items").select("*").eq("restaurant_id", restaurant.id).order("sort_order", { ascending: true }),
      ]);
      if (!active) return;
      const error = categoriesError ?? itemsError;
      if (error) {
        if (lastMenuError.current !== error.message) notify(error.message, "error");
        lastMenuError.current = error.message;
      } else {
        lastMenuError.current = null;
        setCategories((cats as Category[]) ?? []);
        setMenu((items as MenuItem[]) ?? []);
      }
      setLoading(false);
    };
    void refreshMenu();
    const channel = supabase
      .channel(`customer_menu_${restaurant.id}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "categories",
        filter: `restaurant_id=eq.${restaurant.id}`,
      }, () => { void refreshMenu(); })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "menu_items",
        filter: `restaurant_id=eq.${restaurant.id}`,
      }, () => { void refreshMenu(); })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void refreshMenu();
      });
    const pollInterval = window.setInterval(() => { void refreshMenu(); }, 5000);
    return () => {
      active = false;
      window.clearInterval(pollInterval);
      void supabase.removeChannel(channel);
    };
  }, [restaurant?.id, notify]);

  useEffect(() => {
    if (catFilter !== "all" && !categories.some((category) => category.id === catFilter)) {
      setCatFilter("all");
    }
  }, [catFilter, categories]);

  const currency = restaurant?.currency ?? "₹";
  const filtered = menu.filter((m) => m.is_available && (catFilter === "all" || m.category_id === catFilter) && m.name.toLowerCase().includes(search.toLowerCase()));
  const subtotal = Object.values(cart).reduce((s, { item, variant, qty }) => s + variantPrice(item, variant) * qty, 0);
  const totals = computeTotals(subtotal, restaurant?.gst_enabled ? restaurant.gst_percentage : 0, restaurant?.service_charge_percentage ?? 0);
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

  async function placeOrder() {
    if (!restaurant || Object.keys(cart).length === 0) return;
    if (addToExistingOrder && (!addToOrderId || !addToOrderToken)) {
      notify("This add-on order link is invalid. Return to your order and tap Order more again.", "error");
      return;
    }
    if (!addToExistingOrder && mode !== "dine_in" && (!customer.name.trim() || !customer.phone.trim())) { notify("Please enter your name and phone", "error"); return; }
    if (!addToExistingOrder && mode === "delivery" && !customer.address.trim()) { notify("Please enter your delivery address", "error"); return; }
    setPlacing(true);
    if (addToOrderId && addToOrderToken) {
      const { error } = await supabase.rpc("append_customer_order_items", {
        p_order_id: addToOrderId,
        p_token: addToOrderToken,
        p_items: Object.values(cart).map(({ item, variant, qty, note }) => ({
          menu_item_id: item.id,
          quantity: qty,
          variant_label: variant?.label ?? null,
          special_instructions: note || null,
        })),
        p_special_instructions: instructions.trim() || null,
      });
      if (error) {
        setPlacing(false);
        notify(error.message, "error");
        return;
      }
      setPlacing(false);
      setCheckoutOpen(false);
      navigate(`/track/${addToOrderId}/${addToOrderToken}`);
      return;
    }
    // QR / dine-in orders go through the 'qr' channel; online takeaway/delivery through 'online'
    const channel = mode === "dine_in" ? "qr" : "online";
    const orderType: OrderType = mode;
    const orderId = crypto.randomUUID();
    const accessToken = crypto.randomUUID();
    const { error } = await supabase.from("orders").insert({
      id: orderId, access_token: accessToken,
      restaurant_id: restaurant.id, order_type: orderType, order_channel: channel,
      status: "pending", customer_name: customer.name.trim() || null, customer_phone: customer.phone.trim() || null,
      customer_address: mode === "delivery" ? customer.address.trim() : null,
      special_instructions: [tableLabel.trim() ? `Table: ${tableLabel.trim()}` : null, instructions.trim() || null].filter(Boolean).join(" · ") || null,
      subtotal: totals.subtotal, tax_amount: totals.tax_amount, service_charge: totals.service_charge,
      total: totals.total, item_count: totalItems, payment_status: "unpaid",
    });
    if (error) { setPlacing(false); notify(error.message, "error"); return; }
    const newItems = Object.values(cart).map(({ item, variant, qty, note }) => ({
      order_id: orderId, restaurant_id: restaurant.id, menu_item_id: item.id,
      name: item.name, price: variantPrice(item, variant), quantity: qty, is_veg: item.is_veg, emoji: item.emoji,
      variant_label: variant?.label ?? null,
      special_instructions: note || null, status: "pending" as const,
    }));
    const { error: ie } = await supabase.from("order_items").insert(newItems);
    if (ie) { setPlacing(false); notify(ie.message, "error"); return; }
    setPlacing(false);
    setCheckoutOpen(false);
    navigate(`/track/${orderId}/${accessToken}`);
  }

  if (loading) return <div className="flex min-h-screen items-center justify-center bg-stone-50"><p className="text-stone-400">Loading menu…</p></div>;
  if (!restaurant) return <div className="flex min-h-screen flex-col items-center justify-center bg-stone-50 gap-3"><EmptyState icon={<QrCode size={48} />} title="Restaurant not found" subtitle="This link may be invalid." /></div>;

  return (
    <div className="min-h-screen bg-stone-50">
      <div className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-3xl px-4 py-4">
          <div className="flex items-center justify-between">
            <div><h1 className="font-display text-xl font-bold text-stone-900">{restaurant.name}</h1><p className="text-xs text-stone-500">Order & track live</p></div>
            <span className="text-3xl">🍽️</span>
          </div>
          <input placeholder="Search dishes…" value={search} onChange={(e) => setSearch(e.target.value)} className="mt-3 w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200" />
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
            <button onClick={() => setCatFilter("all")} className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${catFilter === "all" ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"}`}>All</button>
            {categories.map((c) => <button key={c.id} onClick={() => setCatFilter(c.id)} className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${catFilter === c.id ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"}`}>{c.name}</button>)}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-3xl space-y-3 px-4 py-5 pb-40">
        {filtered.length === 0 ? <EmptyState icon={<Search size={40} />} title="No items found" /> : filtered.map((item) => {
          const img = item.image_url;
          const hasVariants = !!(item.variants && item.variants.length > 0);
          const inCart = cart[item.id];
          return (
            <div key={item.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-start gap-3">
                {img ? (
                  <img src={img} alt={item.name} className="h-20 w-20 flex-shrink-0 rounded-xl object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
                ) : null}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><VegMark isVeg={item.is_veg} /><p className="truncate font-medium text-stone-900">{item.name}</p>{item.is_bestseller && <Badge color="amber">Bestseller</Badge>}</div>
                  {item.description && <p className="mt-0.5 line-clamp-2 text-xs text-stone-500">{item.description}</p>}
                  {!hasVariants && <p className="mt-1 text-sm font-semibold text-emerald-700">{formatMoney(item.price, currency)}</p>}
                </div>
              </div>
              {hasVariants ? (
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {item.variants!.map((v, vi) => {
                    const k = cartKey(item.id, v.label);
                    const inCart = cart[k];
                    return inCart ? (
                      <div key={vi} className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2">
                        <div><p className="text-xs font-semibold text-stone-900">{v.label}</p><p className="text-xs text-emerald-700">{formatMoney(v.price, currency)}</p></div>
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => changeQty(k, -1)} className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-700"><Minus size={12} /></button>
                          <span className="w-4 text-center text-xs font-bold">{inCart.qty}</span>
                          <button onClick={() => changeQty(k, 1)} className="rounded bg-emerald-200 px-1.5 py-0.5 text-emerald-800"><Plus size={12} /></button>
                        </div>
                      </div>
                    ) : (
                      <button key={vi} onClick={() => addToCart(item, v)} className="rounded-xl border border-stone-200 px-3 py-2 text-left transition hover:border-emerald-400 hover:bg-emerald-50">
                        <p className="text-xs font-semibold text-stone-900">{v.label}</p>
                        <p className="text-xs text-emerald-700">{formatMoney(v.price, currency)}</p>
                      </button>
                    );
                  })}
                </div>
              ) : inCart ? (
                <div className="mt-3 flex items-center justify-end gap-2">
                  <button onClick={() => changeQty(item.id, -1)} className="rounded-lg bg-stone-100 px-2 py-1.5 text-stone-700"><Minus size={16} /></button>
                  <span className="w-6 text-center text-sm font-bold">{inCart.qty}</span>
                  <button onClick={() => changeQty(item.id, 1)} className="rounded-lg bg-emerald-100 px-2 py-1.5 text-emerald-700"><Plus size={16} /></button>
                </div>
              ) : <div className="mt-3 flex justify-end"><Button size="sm" variant="outline" onClick={() => addToCart(item, null)}><Plus size={14} /> Add</Button></div>}
              {inCart && <input value={inCart.note} onChange={(e) => setNote(cartKey(item.id, inCart.variant?.label ?? null), e.target.value)} placeholder="Special instruction…" className="mt-2 w-full rounded-md border border-stone-200 px-2 py-1 text-xs outline-none focus:border-emerald-400" />}
            </div>
          );
        })}
      </div>

      {totalItems > 0 && !checkoutOpen && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white p-4 shadow-lg">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white"><ShoppingCart size={20} /></span>
              <div><p className="text-sm font-semibold text-stone-900">{totalItems} items · {formatMoney(totals.total, currency)}</p><p className="text-xs text-stone-500">Incl. taxes & charges</p></div>
            </div>
            <Button onClick={() => setCheckoutOpen(true)} size="lg">Checkout</Button>
          </div>
        </div>
      )}

      {checkoutOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={() => setCheckoutOpen(false)}>
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-2 font-display text-lg font-bold text-stone-900">{addToExistingOrder ? "Add to your order" : "Checkout"}</h2>
            {addToExistingOrder && <p className="mb-4 text-xs text-stone-500">These items will be added to your existing bill.</p>}
            <div className="mb-4 grid grid-cols-3 gap-2">
              {MODES.map((m) => (
                <button key={m.value} disabled={addToExistingOrder} onClick={() => setMode(m.value)} className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-xs font-medium transition ${mode === m.value ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-stone-200 text-stone-600 hover:bg-stone-50"} ${addToExistingOrder ? "cursor-not-allowed opacity-70" : ""}`}>
                  <m.icon size={18} /> {m.label}
                </button>
              ))}
            </div>
            <div className="divide-y divide-stone-100">
              {Object.entries(cart).map(([k, { item, variant, qty, note }]) => (
                <div key={k} className="py-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-stone-900">{item.emoji} {qty}× {item.name}{variant ? ` (${variant.label})` : ""}</span>
                    <span className="font-medium text-stone-900">{formatMoney(variantPrice(item, variant) * qty, currency)}</span>
                  </div>
                  {note && <input value={note} onChange={(e) => setNote(k, e.target.value)} placeholder="Special instruction…" className="mt-1 w-full rounded-md border border-stone-200 px-2 py-1 text-xs outline-none focus:border-emerald-400" />}
                </div>
              ))}
            </div>
            <div className="space-y-3">
              {mode === "dine_in" && !addToExistingOrder && <Field label="Table number / label"><Input value={tableLabel} onChange={(e) => setTableLabel(e.target.value)} placeholder="e.g. T5 (optional)" /></Field>}
              {mode !== "dine_in" && !addToExistingOrder && (
                <>
                  <Field label="Your name"><div className="relative"><User size={16} className="absolute left-3 top-3 text-stone-400" /><Input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} placeholder="John Doe" className="pl-9" /></div></Field>
                  <Field label="Phone number"><div className="relative"><Phone size={16} className="absolute left-3 top-3 text-stone-400" /><Input value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} placeholder="9876543210" className="pl-9" /></div></Field>
                </>
              )}
              {mode === "delivery" && <Field label="Delivery address"><div className="relative"><MapPin size={16} className="absolute left-3 top-3 text-stone-400" /><Textarea value={customer.address} onChange={(e) => setCustomer({ ...customer, address: e.target.value })} rows={2} placeholder="Flat, street, area, landmark" className="pl-9" /></div></Field>}
              <Field label="Order instructions (optional)"><Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} placeholder="e.g. Less spicy, call on arrival" /></Field>
            </div>
            <div className="mt-4 space-y-1 border-t border-stone-200 pt-3 text-sm">
              <div className="flex justify-between"><span className="text-stone-500">Subtotal</span><span>{formatMoney(totals.subtotal, currency)}</span></div>
              <div className="flex justify-between"><span className="text-stone-500">Tax</span><span>{formatMoney(totals.tax_amount, currency)}</span></div>
              <div className="flex justify-between"><span className="text-stone-500">Service</span><span>{formatMoney(totals.service_charge, currency)}</span></div>
              <div className="flex justify-between border-t border-stone-200 pt-1 font-bold text-stone-900"><span>Total</span><span>{formatMoney(totals.total, currency)}</span></div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button variant="outline" onClick={() => setCheckoutOpen(false)} className="flex-1">Back</Button>
              <Button onClick={placeOrder} disabled={placing} className="flex-1">{placing ? "Placing…" : addToExistingOrder ? "Add to bill" : "Place Order"}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface TrackedItem { name: string; quantity: number; emoji: string; price: number; status: string; variant_label: string | null; }
interface TrackedOrder {
  id: string; restaurant_id: string; restaurant_name: string; status: string; order_type: string; token_number: number;
  item_count: number; customer_name: string | null; subtotal: number; tax_amount: number;
  service_charge: number; total: number; payment_status: string; created_at: string; items: TrackedItem[];
}

export function OrderTracking() {
  const { orderId, token } = useParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [restaurantSlug, setRestaurantSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { notify } = useToast();

  async function fetchOrder() {
    if (!orderId || !token) return;
    const { data, error } = await supabase.rpc("get_order_for_customer", { p_order_id: orderId, p_token: token });
    if (!error && data && data[0]) {
      setOrder(data[0] as unknown as TrackedOrder);
      setLoading(false);
      return true;
    }
    return false;
  }

  useEffect(() => {
    fetchOrder().then((found) => { if (!found) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, token]);

  useEffect(() => {
    if (!order?.restaurant_id) return;
    let active = true;
    supabase.from("restaurants").select("slug").eq("id", order.restaurant_id).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          notify(error.message, "error");
          return;
        }
        if (!data) {
          notify("Restaurant menu link could not be found", "error");
          return;
        }
        setRestaurantSlug(data.slug);
      });
    return () => { active = false; };
  }, [order?.restaurant_id, notify]);

  // Realtime: refetch whenever orders or order_items change for this restaurant.
  // Simple and robust: subscribe to the whole channel and refetch our order.
  useEffect(() => {
    if (!orderId || !token) return;
    const channel = supabase
      .channel(`track_${orderId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `id=eq.${orderId}` }, () => { fetchOrder(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "order_items" }, () => { if (order && order.id === orderId) fetchOrder(); })
      .subscribe();
    const interval = setInterval(() => { fetchOrder(); }, 15000); // fallback poll
    return () => { supabase.removeChannel(channel); clearInterval(interval); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, token, order?.id]);

  if (loading) return <div className="flex min-h-screen items-center justify-center bg-stone-50"><p className="text-stone-400">Loading your order…</p></div>;
  if (!order) return <div className="flex min-h-screen flex-col items-center justify-center bg-stone-50 gap-4"><EmptyState icon={<Receipt size={48} />} title="Order not found" subtitle="This link may be invalid." /><Button onClick={() => navigate("/")}><Home size={16} /> Go home</Button></div>;

  const currency = "₹";
  const steps = ["pending", "accepted", "preparing", "ready", "served"];
  const currentIdx = steps.indexOf(order.status);
  const stepIcons = [<Clock size={18} key="0" />, <CheckCircle2 size={18} key="1" />, <Flame size={18} key="2" />, <Utensils size={18} key="3" />, <ChefHat size={18} key="4" />];
  const stepLabels = ["Received", "Accepted", "Preparing", "Ready", "Served"];

  return (
    <div className="min-h-screen bg-stone-50">
      <div className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6 text-center">
          <div className="mb-3 inline-flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-600 font-display text-3xl font-bold text-white shadow-lg">
            #{order.token_number ?? "—"}
          </div>
          <h1 className="font-display text-2xl font-bold text-stone-900">{order.restaurant_name}</h1>
          <p className="text-sm capitalize text-stone-500">{order.order_type.replace("_", "-")} · {timeAgo(order.created_at)}</p>
        </div>

        {/* Status tracker */}
        <div className="mb-6 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
          <h2 className="mb-5 text-center font-display text-lg font-bold text-stone-900">
            {ORDER_STATUS_LABEL[order.status as keyof typeof ORDER_STATUS_LABEL] ?? order.status}
          </h2>
          <div className="relative flex items-start justify-between">
            <div className="absolute left-[10%] right-[10%] top-5 h-0.5 bg-stone-200">
              <div className="h-full bg-emerald-500 transition-all duration-500" style={{ width: `${Math.max(0, (currentIdx / (steps.length - 1)) * 100)}%` }} />
            </div>
            {steps.map((s, i) => (
              <div key={s} className="relative z-10 flex flex-1 flex-col items-center">
                <div className={`flex h-10 w-10 items-center justify-center rounded-full transition-all duration-300 ${i < currentIdx ? "bg-emerald-600 text-white" : i === currentIdx ? "bg-emerald-600 text-white ring-4 ring-emerald-200" : "bg-stone-100 text-stone-400"}`}>
                  {stepIcons[i]}
                </div>
                <span className={`mt-1.5 text-[10px] font-medium ${i <= currentIdx ? "text-emerald-700" : "text-stone-400"}`}>{stepLabels[i]}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Items with live per-item status */}
        <div className="mb-6 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-stone-900">Your Order</h2>
          <div className="divide-y divide-stone-100">
            {order.items.map((it, idx) => (
              <div key={idx} className="flex items-center justify-between py-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-lg">{it.emoji}</span>
                  <div>
                    <span className="text-stone-900">{it.quantity}× {it.name}{it.variant_label ? <span className="text-stone-400"> ({it.variant_label})</span> : null}</span>
                    <p className="text-xs capitalize text-stone-400">{it.status}</p>
                  </div>
                </div>
                <span className="font-medium text-stone-700">{formatMoney(it.price * it.quantity, currency)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-1 border-t border-stone-200 pt-3 text-sm">
            <div className="flex justify-between"><span className="text-stone-500">Subtotal</span><span>{formatMoney(order.subtotal, currency)}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">Tax</span><span>{formatMoney(order.tax_amount, currency)}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">Service</span><span>{formatMoney(order.service_charge, currency)}</span></div>
            <div className="flex justify-between border-t border-stone-200 pt-1 font-bold text-stone-900"><span>Total</span><span>{formatMoney(order.total, currency)}</span></div>
          </div>
        </div>

        <p className="mb-4 text-center text-xs text-stone-400">Save this page — it updates live as the kitchen works on your order.</p>
        <div className="text-center">
          <Button variant="outline" disabled={!restaurantSlug} onClick={() => {
            if (!restaurantSlug) return;
            const canAppend = order.payment_status === "unpaid" && !["served", "completed", "cancelled"].includes(order.status) && !!token;
            const addOnQuery = canAppend
              ? `?addToOrder=${encodeURIComponent(order.id)}&addToToken=${encodeURIComponent(token!)}&type=${encodeURIComponent(order.order_type)}`
              : "";
            navigate(`/order/${restaurantSlug}${addOnQuery}`);
          }}><ArrowLeft size={16} /> Order more</Button>
        </div>
      </div>
    </div>
  );
}
