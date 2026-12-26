import { useEffect, useRef, useState } from "react";
import { Plus, Pencil, Trash2, BookOpen, ToggleLeft, ToggleRight, Upload } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { useRealtimeQuery } from "@/lib/useRealtime";
import { PageHeader } from "@/components/DashboardLayout";
import { Modal } from "@/components/Modal";
import { Badge, Button, EmptyState, Field, Input, Select, Textarea, VegMark } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { formatMoney } from "@/lib/format";
import { extractMenuText, parseMenuText, type ParsedMenuItem } from "@/lib/menuImport";
import type { Category, MenuItem, MenuItemVariant } from "@/types";

interface MenuImportRow extends ParsedMenuItem {
  id: number;
  isVeg: boolean;
}

export function OwnerMenu() {
  const { restaurant } = useAuth();
  const rid = restaurant?.id;
  const currency = restaurant?.currency ?? "₹";
  const { notify } = useToast();
  const { data: items, refresh } = useRealtimeQuery<MenuItem>({
    table: "menu_items", filterColumn: "restaurant_id", filterValue: rid,
    select: "*, category:categories(id, name)", orderBy: { column: "sort_order", ascending: true },
  });
  const { data: categories, refresh: refreshCategories } = useRealtimeQuery<Category>({
    table: "categories", filterColumn: "restaurant_id", filterValue: rid,
    orderBy: { column: "sort_order", ascending: true },
  });
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [catFilter, setCatFilter] = useState<string>("all");
  const [categoryEditing, setCategoryEditing] = useState<Category | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [savingImport, setSavingImport] = useState(false);
  const [importProgress, setImportProgress] = useState({ progress: 0, message: "" });
  const [importError, setImportError] = useState("");
  const [importRows, setImportRows] = useState<MenuImportRow[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const filtered = items.filter((i) => catFilter === "all" || i.category_id === catFilter);

  useEffect(() => {
    if (catFilter !== "all" && !categories.some((category) => category.id === catFilter)) {
      setCatFilter("all");
    }
  }, [catFilter, categories]);

  async function readMenuFile(file: File) {
    setImportOpen(true);
    setImportRows([]);
    setImportError("");
    setImportProgress({ progress: 0, message: "Preparing file" });
    setImporting(true);
    try {
      const text = await extractMenuText(file, (progress, message) => {
        setImportProgress({ progress: Math.max(0, Math.min(1, progress)), message });
      });
      const isCsv = file.name.toLowerCase().endsWith(".csv");
      const rows = parseMenuText(text, isCsv).map((row, id) => ({ ...row, id, isVeg: true }));
      if (rows.length === 0) {
        throw new Error("No menu items with prices were found. Try a clearer photo or a CSV/TXT file.");
      }
      setImportRows(rows);
      setImportProgress({ progress: 1, message: `Found ${rows.length} menu items` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not read this menu file.";
      setImportError(message);
      notify(message, "error");
    } finally {
      setImporting(false);
    }
  }

  async function saveImportedMenu() {
    if (!rid || importRows.length === 0 || savingImport) return;
    if (importRows.some((row) => !row.name.trim()
      || !Number.isFinite(row.price)
      || row.price <= 0
      || row.variants?.some((variant) => !Number.isFinite(variant.price) || variant.price <= 0))) {
      notify("Every item needs a name and a price greater than zero.", "error");
      return;
    }
    const categoryNames = [...new Set(importRows.map((row) => row.category.trim()).filter(Boolean))];
    const categoryIds = new Map(categories.map((category) => [category.name.toLocaleLowerCase(), category.id]));
    const categoriesToCreate = categoryNames.filter((name) => !categoryIds.has(name.toLocaleLowerCase()));
    let categoriesCreated = false;
    setSavingImport(true);
    try {
      if (categoriesToCreate.length > 0) {
        const { data, error } = await supabase.from("categories").insert(
          categoriesToCreate.map((name, index) => ({
            restaurant_id: rid,
            name,
            sort_order: categories.length + index,
          }))
        ).select("id, name");
        if (error) {
          notify(error.message, "error");
          return;
        }
        categoriesCreated = true;
        for (const category of data ?? []) categoryIds.set(category.name.toLocaleLowerCase(), category.id);
      }

      const { error } = await supabase.from("menu_items").insert(importRows.map((row, index) => ({
        restaurant_id: rid,
        category_id: categoryIds.get(row.category.trim().toLocaleLowerCase()) ?? null,
        name: row.name.trim(),
        description: null,
        price: row.price,
        variants: row.variants,
        is_veg: row.isVeg,
        is_available: true,
        is_bestseller: false,
        image_url: null,
        sort_order: items.length + index,
      })));
      if (error) {
        throw new Error(categoriesCreated
          ? `Categories were created, but menu items could not be saved: ${error.message}`
          : error.message);
      }

      notify(`Added ${importRows.length} menu items`, "success");
      setImportOpen(false);
      setImportRows([]);
      refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save the imported menu.", "error");
    } finally {
      setSavingImport(false);
    }
  }

  async function toggleAvailability(item: MenuItem) {
    const { error } = await supabase.from("menu_items").update({ is_available: !item.is_available }).eq("id", item.id);
    if (error) notify(error.message, "error"); else notify(`"${item.name}" ${!item.is_available ? "available" : "unavailable"}`);
  }
  async function removeItem(item: MenuItem) {
    if (!confirm(`Delete "${item.name}"? This cannot be undone.`)) return;
    const { error } = await supabase.from("menu_items").delete().eq("id", item.id);
    if (error) notify(error.message, "error"); else notify(`Deleted "${item.name}"`, "success");
  }
  async function renameCategory(event: React.FormEvent) {
    event.preventDefault();
    if (!rid || !categoryEditing || savingCategory) return;
    const name = categoryName.trim();
    if (!name) {
      notify("Category name is required", "error");
      return;
    }
    if (categories.some((category) =>
      category.id !== categoryEditing.id && category.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    )) {
      notify("A category with this name already exists", "error");
      return;
    }

    setSavingCategory(true);
    const { error } = await supabase.from("categories")
      .update({ name })
      .eq("id", categoryEditing.id)
      .eq("restaurant_id", rid);
    setSavingCategory(false);
    if (error) {
      notify(error.message, "error");
      return;
    }
    notify("Category renamed", "success");
    setCategoryEditing(null);
    void refreshCategories();
  }
  async function deleteCategory(category: Category) {
    if (!rid) return;
    const itemCount = items.filter((item) => item.category_id === category.id).length;
    const consequence = itemCount > 0
      ? ` ${itemCount} ${itemCount === 1 ? "item will" : "items will"} become uncategorized.`
      : "";
    if (!confirm(`Delete category "${category.name}"?${consequence} This cannot be undone.`)) return;

    const { error } = await supabase.from("categories")
      .delete()
      .eq("id", category.id)
      .eq("restaurant_id", rid);
    if (error) {
      notify(error.message, "error");
      return;
    }
    if (catFilter === category.id) setCatFilter("all");
    notify(`Deleted category "${category.name}"`, "success");
    await Promise.all([refreshCategories(), refresh()]);
  }

  return (
    <div>
      <PageHeader title="Menu Management" subtitle={`${items.length} items across ${categories.length} categories`}
        actions={<>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,.pdf,.csv,.txt"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void readMenuFile(file);
            }}
          />
          <Button variant="outline" disabled={importing || savingImport} onClick={() => fileInput.current?.click()}><Upload size={16} /> Import Menu</Button>
          <Button onClick={() => { setEditing(null); setShowForm(true); }}><Plus size={16} /> Add Item</Button>
        </>} />
      <div className="mb-5 flex flex-wrap gap-2">
        <button onClick={() => setCatFilter("all")} className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${catFilter === "all" ? "bg-stone-900 text-white" : "bg-white text-stone-600 border border-stone-200 hover:bg-stone-50"}`}>All ({items.length})</button>
        {categories.map((c) => {
          const count = items.filter((i) => i.category_id === c.id).length;
          return (
            <div key={c.id} className={`inline-flex items-center rounded-full border text-sm transition ${catFilter === c.id ? "border-stone-900 bg-stone-900 text-white" : "border-stone-200 bg-white text-stone-600"}`}>
              <button onClick={() => setCatFilter(c.id)} className="py-1.5 pl-3.5 pr-2 font-medium">{c.name} ({count})</button>
              <button
                type="button"
                aria-label={`Rename ${c.name} category`}
                title="Rename category"
                onClick={() => { setCategoryName(c.name); setCategoryEditing(c); }}
                className="rounded-full p-1.5 hover:bg-black/10"
              ><Pencil size={14} /></button>
              <button
                type="button"
                aria-label={`Delete ${c.name} category`}
                title="Delete category"
                onClick={() => void deleteCategory(c)}
                className="mr-1 rounded-full p-1.5 text-red-600 hover:bg-red-50"
              ><Trash2 size={14} /></button>
            </div>
          );
        })}
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={<BookOpen size={40} />} title="No menu items yet" subtitle="Add your first dish to start taking orders." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => (
            <div key={item.id} className={`flex gap-3 rounded-2xl border bg-white p-4 shadow-sm transition hover:shadow-md ${item.is_available ? "border-stone-200" : "border-stone-200 opacity-60"}`}>
              {item.image_url ? (
                <img src={item.image_url} alt={item.name} className="h-16 w-16 flex-shrink-0 rounded-xl object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><VegMark isVeg={item.is_veg} /><h3 className="truncate font-semibold text-stone-900">{item.name}</h3></div>
                <p className="mt-0.5 line-clamp-2 text-xs text-stone-500">{item.description}</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {item.variants && item.variants.length > 0
                    ? item.variants.map((v, idx) => <Badge key={idx} color="stone">{v.label} {formatMoney(v.price, currency)}</Badge>)
                    : <span className="font-semibold text-emerald-700">{formatMoney(item.price, currency)}</span>}
                  <Badge color={item.is_available ? "green" : "stone"}>{item.is_available ? "Available" : "Off"}</Badge>
                  {item.is_bestseller && <Badge color="amber">Bestseller</Badge>}
                </div>
                <div className="mt-2 flex items-center gap-1">
                  <button onClick={() => toggleAvailability(item)} className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700" title="Toggle availability">{item.is_available ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}</button>
                  <button onClick={() => { setEditing(item); setShowForm(true); }} className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"><Pencil size={16} /></button>
                  <button onClick={() => removeItem(item)} className="rounded-lg p-1.5 text-stone-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={16} /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {showForm && <MenuItemForm item={editing} categories={categories} restaurantId={rid!} currency={currency} onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); refresh(); }} onNotify={notify} />}
      {categoryEditing && (
        <Modal open onClose={() => setCategoryEditing(null)} title="Rename category">
          <form onSubmit={renameCategory} className="space-y-4">
            <Field label="Category name">
              <Input autoFocus value={categoryName} onChange={(event) => setCategoryName(event.target.value)} maxLength={60} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={savingCategory} onClick={() => setCategoryEditing(null)}>Cancel</Button>
              <Button type="submit" disabled={savingCategory}>{savingCategory ? "Saving…" : "Save name"}</Button>
            </div>
          </form>
        </Modal>
      )}
      {importOpen && (
        <Modal open onClose={() => setImportOpen(false)} title="Import menu" maxWidth="max-w-3xl">
          <div className="space-y-4">
            <p className="text-sm text-stone-600">
              Upload a menu photo, PDF, CSV, or TXT file. Photos and scanned PDFs are read in your browser using English OCR; review the extracted names, prices, and categories before saving.
            </p>
            {importing && (
              <div className="space-y-2">
                <div className="h-2 overflow-hidden rounded-full bg-stone-100">
                  <div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${Math.round(importProgress.progress * 100)}%` }} />
                </div>
                <p className="text-xs text-stone-500">{importProgress.message || "Reading menu…"}</p>
              </div>
            )}
            {importError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{importError}</p>}
            {importRows.length > 0 && (
              <>
                <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
                  {importRows.map((row) => (
                    <div key={row.id} className="rounded-xl border border-stone-200 p-3">
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        <Input aria-label="Dish name" value={row.name} onChange={(event) => setImportRows((current) => current.map((item) => item.id === row.id ? { ...item, name: event.target.value } : item))} />
                        <Input aria-label={`Category for ${row.name}`} value={row.category} placeholder="Category (optional)" onChange={(event) => setImportRows((current) => current.map((item) => item.id === row.id ? { ...item, category: event.target.value } : item))} />
                        <Select aria-label={`Dietary type for ${row.name}`} value={row.isVeg ? "veg" : "non-veg"} onChange={(event) => setImportRows((current) => current.map((item) => item.id === row.id ? { ...item, isVeg: event.target.value === "veg" } : item))}>
                          <option value="veg">Vegetarian</option>
                          <option value="non-veg">Non-vegetarian</option>
                        </Select>
                        <button type="button" aria-label={`Remove ${row.name}`} onClick={() => setImportRows((current) => current.filter((item) => item.id !== row.id))} className="rounded-lg px-3 text-sm text-red-600 hover:bg-red-50">Remove</button>
                      </div>
                      {row.variants ? (
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {row.variants.map((variant, variantIndex) => (
                            <Field key={`${row.id}-${variant.label}`} label={`${variant.label} price`}>
                              <Input
                                aria-label={`${variant.label} price for ${row.name}`}
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={variant.price}
                                onChange={(event) => setImportRows((current) => current.map((item) => {
                                  if (item.id !== row.id || !item.variants) return item;
                                  const variants = item.variants.map((entry, index) => index === variantIndex
                                    ? { ...entry, price: Number(event.target.value) }
                                    : entry);
                                  return { ...item, variants, price: variants[0].price };
                                }))}
                              />
                            </Field>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-3 max-w-48">
                          <Input aria-label={`Price for ${row.name}`} type="number" min="0.01" step="0.01" value={row.price} onChange={(event) => setImportRows((current) => current.map((item) => item.id === row.id ? { ...item, price: Number(event.target.value) } : item))} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-amber-700">Check every extracted price and dietary type. Dishes default to vegetarian because OCR cannot reliably determine this.</p>
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setImportOpen(false)}>Cancel</Button>
              <Button type="button" disabled={importing || savingImport || importRows.length === 0} onClick={() => void saveImportedMenu()}>
                {savingImport ? "Saving…" : importing ? "Reading…" : `Add ${importRows.length} items`}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function MenuItemForm({ item, categories, restaurantId, currency, onClose, onSaved, onNotify }: {
  item: MenuItem | null; categories: Category[]; restaurantId: string; currency: string;
  onClose: () => void; onSaved: () => void; onNotify: (m: string, t?: "success" | "error") => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(item ? String(item.price) : "");
  const [categoryId, setCategoryId] = useState(item?.category_id ?? categories[0]?.id ?? "");
  const [isVeg, setIsVeg] = useState(item?.is_veg ?? true);
  const [isAvailable, setIsAvailable] = useState(item?.is_available ?? true);
  const [isBestseller, setIsBestseller] = useState(item?.is_bestseller ?? false);
  const [imageUrl, setImageUrl] = useState(item?.image_url ?? "");
  const variantLabels = item?.variants?.map((variant) => variant.label) ?? [];
  const initialSizeMode = variantLabels.join(",").toLowerCase() === "small,medium,large"
    ? "sml"
    : variantLabels.join(",").toLowerCase() === "half,full"
      ? "half"
      : "single";
  const [sizeMode, setSizeMode] = useState<"single" | "sml" | "half">(initialSizeMode);
  const [sizePrices, setSizePrices] = useState<Record<string, string>>(
    Object.fromEntries((item?.variants ?? []).map((variant) => [variant.label.toLowerCase(), String(variant.price)]))
  );
  const [saving, setSaving] = useState(false);
  const [showCatForm, setShowCatForm] = useState(false);
  const [newCat, setNewCat] = useState("");

  async function saveCategory() {
    if (!newCat.trim()) return;
    const { data, error } = await supabase.from("categories").insert({ restaurant_id: restaurantId, name: newCat.trim(), sort_order: 99 }).select("id, name").single();
    if (error) { onNotify(error.message, "error"); return; }
    setCategoryId(data.id); setNewCat(""); setShowCatForm(false); onNotify("Category added", "success");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const sizeVariantLabels = sizeMode === "sml" ? ["Small", "Medium", "Large"] : sizeMode === "half" ? ["Half", "Full"] : [];
    const sizeVariants: MenuItemVariant[] = sizeVariantLabels.map((label) => ({
      label,
      price: Number(sizePrices[label.toLowerCase()] || 0),
    }));
    const hasVariants = sizeVariants.length > 0;
    if (!name.trim() || (sizeMode === "single" && !price)) { onNotify("Name and price are required", "error"); return; }
    if (hasVariants && sizeVariants.some((variant) => variant.price <= 0)) { onNotify("Enter a price for every dish size", "error"); return; }
    setSaving(true);
    const payload = {
      restaurant_id: restaurantId, category_id: categoryId || null, name: name.trim(),
      description: description.trim() || null,
      price: hasVariants ? sizeVariants[0].price : Number(price),
      variants: hasVariants ? sizeVariants : null,
      is_veg: isVeg, is_available: isAvailable, is_bestseller: isBestseller,
      image_url: imageUrl.trim() || null,
    };
    const { error } = item ? await supabase.from("menu_items").update(payload).eq("id", item.id) : await supabase.from("menu_items").insert(payload);
    setSaving(false);
    if (error) { onNotify(error.message, "error"); return; }
    onNotify(item ? "Item updated" : "Item added", "success"); onSaved();
  }

  return (
    <Modal open onClose={onClose} title={item ? "Edit menu item" : "Add menu item"} maxWidth="max-w-lg">
      <form onSubmit={save} className="space-y-4">
        <div className="flex gap-3">
          <div className="flex-1"><Field label="Dish name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Butter Paneer" /></Field></div>
        </div>
        <Field label="Image URL">
          <div className="flex gap-3">
            {imageUrl ? (
              <img src={imageUrl} alt="preview" className="h-14 w-14 rounded-xl object-cover" onError={(e) => { (e.target as HTMLImageElement).style.opacity = "0.3"; }} />
            ) : null}
            <div className="flex-1 space-y-2">
              <Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://example.com/photo.jpg" />
            </div>
          </div>
        </Field>
        <Field label="Description"><Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Short description of the dish" /></Field>

        <Field label="Dish sizes">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" checked={sizeMode === "single"} onChange={() => setSizeMode("single")} className="accent-emerald-600" />
              None (single price)
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" checked={sizeMode === "sml"} onChange={() => setSizeMode("sml")} className="accent-emerald-600" />
              Small, Medium, Large
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" checked={sizeMode === "half"} onChange={() => setSizeMode("half")} className="accent-emerald-600" />
              Half, Full
            </label>
          </div>
        </Field>

        {sizeMode === "single" ? (
          <Field label={`Price (${currency})`}><Input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></Field>
        ) : (
          <div className={`grid gap-3 ${sizeMode === "sml" ? "grid-cols-3" : "grid-cols-2"}`}>
            {(sizeMode === "sml" ? ["Small", "Medium", "Large"] : ["Half", "Full"]).map((label) => (
              <Field key={label} label={`${label} (${currency})`}>
                <Input type="number" step="0.01" min="0" value={sizePrices[label.toLowerCase()] ?? ""} onChange={(e) => setSizePrices((prices) => ({ ...prices, [label.toLowerCase()]: e.target.value }))} placeholder="0.00" />
              </Field>
            ))}
          </div>
        )}

        <Field label="Category">
          <div className="flex gap-2">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="flex-1">{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            <Button type="button" variant="outline" size="md" onClick={() => setShowCatForm((s) => !s)}><Plus size={16} /></Button>
          </div>
        </Field>
        {showCatForm && (
          <div className="flex gap-2 rounded-xl bg-stone-50 p-3">
            <Input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="New category name" />
            <Button type="button" variant="secondary" size="md" onClick={saveCategory}>Add</Button>
          </div>
        )}
        <div className="flex gap-6">
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="radio" checked={isVeg} onChange={() => setIsVeg(true)} className="accent-emerald-600" /><VegMark isVeg /> Veg</label>
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="radio" checked={!isVeg} onChange={() => setIsVeg(false)} className="accent-red-600" /><VegMark isVeg={false} /> Non-veg</label>
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={isAvailable} onChange={(e) => setIsAvailable(e.target.checked)} className="accent-emerald-600" /> Available</label>
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={isBestseller} onChange={(e) => setIsBestseller(e.target.checked)} className="accent-amber-500" /> Bestseller</label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : item ? "Save changes" : "Add item"}</Button>
        </div>
      </form>
    </Modal>
  );
}
