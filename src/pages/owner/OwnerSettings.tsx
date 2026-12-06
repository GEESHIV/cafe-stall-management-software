import { useEffect, useState } from "react";
import { Save, Store, Globe, Copy, Check, QrCode, Wallet, Star } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/DashboardLayout";
import { QrCard } from "@/components/QrCard";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { useToast } from "@/components/Toast";
import type { Restaurant } from "@/types";

export function OwnerSettings() {
  const { restaurant } = useAuth();
  const { notify } = useToast();
  const [form, setForm] = useState<Restaurant | null>(restaurant);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => { setForm(restaurant); }, [restaurant]);
  if (!form) return null;
  const f = form;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const menuLink = `${origin}/order/${f.slug}`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const { error } = await supabase.from("restaurants").update({
      name: f.name, address: f.address, phone: f.phone,
      gst_enabled: f.gst_enabled, gst_percentage: Number(f.gst_percentage) || 0,
      service_charge_percentage: Number(f.service_charge_percentage) || 0, currency: f.currency || "₹",
      upi_id: f.upi_id?.trim() || null, upi_name: f.upi_name?.trim() || null,
      google_review_url: f.google_review_url?.trim() || null,
    }).eq("id", f.id);
    setSaving(false);
    if (error) notify(error.message, "error"); else notify("Settings saved", "success");
  }
  function copy(text: string, key: string) {
    navigator.clipboard.writeText(text); setCopied(key);
    setTimeout(() => setCopied(null), 2000); notify("Copied to clipboard", "success");
  }

  return (
    <div>
      <PageHeader title="Settings" subtitle="Restaurant profile, payments, tax, and your customer QR" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <form onSubmit={save} className="space-y-5 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2 border-b border-stone-100 pb-3"><Store size={20} className="text-emerald-600" /><h2 className="font-display text-lg font-bold text-stone-900">Restaurant Profile</h2></div>
            <Field label="Restaurant name"><Input value={f.name} onChange={(e) => setForm({ ...f, name: e.target.value })} /></Field>
            <Field label="Address"><Textarea value={f.address ?? ""} onChange={(e) => setForm({ ...f, address: e.target.value })} rows={2} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone"><Input value={f.phone ?? ""} onChange={(e) => setForm({ ...f, phone: e.target.value })} /></Field>
              <Field label="Currency symbol"><Input value={f.currency} onChange={(e) => setForm({ ...f, currency: e.target.value })} maxLength={3} /></Field>
            </div>
            <div className="flex items-center gap-2 border-b border-stone-100 pb-3 pt-2"><Wallet size={20} className="text-emerald-600" /><h2 className="font-display text-lg font-bold text-stone-900">UPI Payment Details</h2></div>
            <p className="text-xs text-stone-500">Customers see a scannable UPI QR after checkout, pre-filled with your details and the bill amount.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="UPI ID / VPA"><Input value={f.upi_id ?? ""} onChange={(e) => setForm({ ...f, upi_id: e.target.value })} placeholder="e.g. myrestaurant@okhdfcbank" /></Field>
              <Field label="UPI payee name"><Input value={f.upi_name ?? ""} onChange={(e) => setForm({ ...f, upi_name: e.target.value })} placeholder="e.g. Royal Palace" /></Field>
            </div>
            <div className="flex items-center gap-2 border-b border-stone-100 pb-3 pt-2"><Star size={20} className="text-amber-500" /><h2 className="font-display text-lg font-bold text-stone-900">Google Review</h2></div>
            <p className="text-xs text-stone-500">After paying, the customer sees a QR that opens your Google review page.</p>
            <Field label="Google review URL"><Input value={f.google_review_url ?? ""} onChange={(e) => setForm({ ...f, google_review_url: e.target.value })} placeholder="https://g.page/r/…/review or Google Maps link" /></Field>
            <div className="flex items-center gap-2 border-b border-stone-100 pb-3 pt-2"><h2 className="font-display text-lg font-bold text-stone-900">Tax & Charges</h2></div>
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" checked={f.gst_enabled} onChange={(e) => setForm({ ...f, gst_enabled: e.target.checked })} className="h-5 w-5 accent-emerald-600" />
              <span className="text-sm font-medium text-stone-700">Enable GST / tax on bills</span>
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="GST / tax percentage (%)"><Input type="number" step="0.01" min="0" max="100" value={f.gst_percentage} onChange={(e) => setForm({ ...f, gst_percentage: Number(e.target.value) })} disabled={!f.gst_enabled} /></Field>
              <Field label="Service charge percentage (%)"><Input type="number" step="0.01" min="0" max="100" value={f.service_charge_percentage} onChange={(e) => setForm({ ...f, service_charge_percentage: Number(e.target.value) })} /></Field>
            </div>
            <div className="flex justify-end pt-2"><Button type="submit" disabled={saving}><Save size={16} /> {saving ? "Saving…" : "Save changes"}</Button></div>
          </form>
        </div>
        <div className="space-y-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center gap-2"><QrCode size={18} className="text-emerald-600" /><h2 className="font-display text-base font-bold text-stone-900">Menu QR Code</h2></div>
            <p className="mb-3 text-xs text-stone-500">Print this and put it on tables or the counter. Customers scan, order, and track live with a token number.</p>
            <div className="flex justify-center"><QrCard url={menuLink} title="Scan & Order" subtitle="Menu · Order · Live tracking" /></div>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-stone-50 p-3">
              <span className="flex-1 truncate text-xs text-stone-600">{menuLink}</span>
              <button onClick={() => copy(menuLink, "menu")} className="rounded-lg bg-white p-1.5 text-stone-500 hover:text-emerald-600">{copied === "menu" ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}</button>
            </div>
          </div>
          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center gap-2"><Globe size={18} className="text-sky-600" /><h2 className="font-display text-base font-bold text-stone-900">Menu Link</h2></div>
            <p className="text-xs text-stone-500">Share this link on WhatsApp or Instagram for online orders (takeaway / delivery).</p>
            <p className="mt-2 rounded-xl bg-stone-50 p-3 font-mono text-xs text-stone-700">/order/{f.slug}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
