const sdkUrl = "https://esm.sh/@supabase/supabase-js@2";
let supabase;
let session;
let products = [];
let banners = [];
let collections = [];
let editingId = null;
let editingImageUrl = "";
let editingBannerId = null;
let editingBannerImageUrl = "";
let editingMobileBannerImageUrl = "";
let editingCollectionImageUrl = "";
let collectionSlugIsManual = false;

const $ = selector => document.querySelector(selector);
const loginView = $("#loginView");
const dashboard = $("#dashboard");
const loginMessage = $("#loginMessage");
const notice = $("#notice");
const productForm = $("#productForm");
const collectionForm = $("#collectionForm");
const bannerForm = $("#bannerForm");
const productDialog = $("#productDialog");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function money(value) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value) || 0); }
function flash(message, isError = false, target = notice) {
  target.textContent = message;
  target.classList.toggle("is-error", isError);
}
async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}), ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = response.status === 413
      ? "O servidor recusou o envio por causa do tamanho da imagem. Escolha uma imagem menor e tente novamente."
      : `Não consegui concluir essa ação (HTTP ${response.status}).`;
    throw new Error(data.error || fallback);
  }
  return data;
}
function showLogin(message = "") {
  loginView.hidden = false;
  dashboard.hidden = true;
  $("#signOut").hidden = !session;
  flash(message, Boolean(message), loginMessage);
}
async function showDashboard() {
  if (!session) return showLogin();
  try {
    const allowed = await api("/api/admin/session");
    loginView.hidden = true;
    dashboard.hidden = false;
    $("#signOut").hidden = false;
    $("#adminBadge").textContent = allowed.email;
    await loadCollections();
    await Promise.all([loadProducts(), loadBanners()]);
  } catch (error) {
    showLogin(error.message);
  }
}
async function initialize() {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("A API da loja não foi encontrada na Vercel. Verifique se o projeto foi publicado com o servidor Express habilitado e tente novamente.");
    const config = await response.json();
    if (!config.authReady) throw new Error("A conexão de contas do Supabase ainda não está pronta no servidor.");
    const { createClient } = await import(sdkUrl);
    supabase = createClient(config.supabaseUrl, config.supabaseKey);
    session = (await supabase.auth.getSession()).data.session;
    await showDashboard();
    supabase.auth.onAuthStateChange((_event, nextSession) => {
      session = nextSession;
      if (session) showDashboard(); else showLogin();
    });
  } catch (error) {
    showLogin(error.message);
  }
}

function productRow(product) {
  const image = product.imageUrl
    ? `<img class="product-thumb" src="${esc(product.imageUrl)}" alt="" />`
    : `<span class="product-thumb" style="--a:${esc(product.art?.[0] || "#b4a7f3")};--b:${esc(product.art?.[1] || "#6b5bbb")}"></span>`;
  const stockValue = product.stock === null || product.stock === undefined ? "" : Number(product.stock);
  const stockLabel = product.stock === null || product.stock === undefined ? "Não definido" : Number(product.stock) === 0 ? "Esgotado" : `${product.stock} disponível(is)`;
  return `<article class="product-row ${product.active ? "" : "is-hidden"}" data-product-row="${esc(product.id)}">
    <div class="product-summary">${image}<div><strong>${esc(product.name)}</strong><small>${esc(product.categoryLabel || product.category)}${collections.find(item => item.id === product.collectionId) ? ` · ${esc(collections.find(item => item.id === product.collectionId).name)}` : ""}${product.active ? "" : " · oculto na loja"}</small></div></div>
    <span class="product-price">${money(product.price)}</span>
    <div><div class="stock-editor"><input data-stock-input="${esc(product.id)}" type="number" min="0" step="1" value="${stockValue}" aria-label="Quantidade em estoque de ${esc(product.name)}" placeholder="—" /><button type="button" data-save-stock="${esc(product.id)}">Salvar</button></div><small class="stock-note">${stockLabel}</small></div>
    <div class="row-actions"><button class="row-action" type="button" data-edit-product="${esc(product.id)}">Editar</button><button class="row-action danger" type="button" data-delete-product="${esc(product.id)}">Excluir</button></div>
  </article>`;
}
async function loadProducts() {
  const holder = $("#productList");
  holder.innerHTML = '<div class="loading-card">Carregando produtos…</div>';
  try {
    ({ products } = await api("/api/admin/products"));
    const inventoryGroups = [
      ["Produtos lacrados e acessórios", products.filter(product => product.catalogSection !== "avulsas"), "Ainda não há produtos lacrados ou acessórios."],
      ["Cartas avulsas", products.filter(product => product.catalogSection === "avulsas"), "Ainda não há cartas avulsas cadastradas."]
    ];
    holder.innerHTML = inventoryGroups.map(([title, items, empty]) => `<section class="inventory-group"><div class="inventory-group-heading"><h3>${title}</h3><span>${items.length} ${items.length === 1 ? "item" : "itens"}</span></div><div class="product-list">${items.length ? items.map(productRow).join("") : `<div class="empty-state">${empty}</div>`}</div></section>`).join("");
  } catch (error) {
    holder.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
    flash(error.message, true);
  }
}
function bannerRow(banner) {
  const active = banner.is_active !== false;
  const linkedCollection = collections.find(item => item.id === banner.collection_id);
  return `<article class="banner-row ${active ? "" : "is-hidden"}" data-banner-row="${esc(banner.id)}"><img src="${esc(banner.image_url)}" alt="" /><div class="banner-row-footer"><div><strong>${esc(banner.title)}</strong><small>${active ? "Visível na página inicial" : "Oculto na página inicial"}${banner.mobile_image_url ? " · arte mobile definida" : " · mesma arte em todas as telas"}${linkedCollection ? ` · catálogo filtrado: ${esc(linkedCollection.name)}` : " · sem coleção vinculada (usa o link manual)"}</small></div><div><button type="button" class="row-action" data-edit-banner="${esc(banner.id)}">Alterar</button><button type="button" class="row-action" data-toggle-banner="${esc(banner.id)}">${active ? "Ocultar" : "Mostrar"}</button><button type="button" class="row-action danger" data-delete-banner="${esc(banner.id)}">Excluir</button></div></div></article>`;
}
function collectionRow(collection) {
  const image = collection.imageUrl ? `<img class="collection-row-image" src="${esc(collection.imageUrl)}" alt="" />` : '<span class="collection-row-image collection-row-placeholder">✦</span>';
  const metadata = [collection.code, collection.language, collection.releaseYear, collection.cardCount === null || collection.cardCount === undefined ? "" : `${collection.cardCount} cartas`].filter(Boolean).join(" · ");
  return `<article class="collection-row ${collection.active ? "" : "is-hidden"}">${image}<div class="collection-row-copy"><strong>${esc(collection.name)}</strong><small>/${esc(collection.slug)}${metadata ? ` · ${esc(metadata)}` : ""} · ${collection.productCount || 0} produto(s) · ${collection.bannerCount || 0} banner(s)${collection.active ? "" : " · oculta"}</small></div><div class="row-actions"><button type="button" class="row-action" data-edit-collection="${esc(collection.id)}">Editar</button><button type="button" class="row-action danger" data-delete-collection="${esc(collection.id)}">Excluir</button></div></article>`;
}
function fillCollectionSelects() {
  const productSelect = productForm.elements.namedItem("collectionId");
  const productValue = productSelect.value;
  productSelect.innerHTML = `<option value="">Sem coleção</option>${collections.map(item => `<option value="${esc(item.id)}">${esc(item.name)}${item.active ? "" : " (oculta)"}</option>`).join("")}`;
  if ([...productSelect.options].some(option => option.value === productValue)) productSelect.value = productValue;
  const bannerSelect = bannerForm.elements.namedItem("collectionId");
  const bannerValue = bannerSelect.value;
  bannerSelect.innerHTML = `<option value="">Sem coleção (usar link acima)</option>${collections.filter(item => item.active).map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("")}`;
  if ([...bannerSelect.options].some(option => option.value === bannerValue)) bannerSelect.value = bannerValue;
}
async function loadCollections() {
  const holder = $("#collectionList");
  holder.innerHTML = '<div class="loading-card">Carregando coleções…</div>';
  try {
    ({ collections } = await api("/api/admin/collections"));
    holder.innerHTML = collections.length ? collections.map(collectionRow).join("") : '<div class="empty-state">Ainda não há coleções. Crie a primeira aqui ao lado.</div>';
    fillCollectionSelects();
  } catch (error) {
    holder.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
    flash(error.message, true);
  }
}
async function loadBanners() {
  const holder = $("#bannerList");
  holder.innerHTML = '<div class="loading-card">Carregando banners…</div>';
  try {
    ({ banners } = await api("/api/admin/banners"));
    holder.innerHTML = banners.length ? banners.map(bannerRow).join("") : '<div class="empty-state">Ainda não há banners salvos. Adicione um para exibir no início da loja.</div>';
  } catch (error) {
    holder.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
    flash(error.message, true);
  }
}
function slugify(value) {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
}
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Não consegui ler a imagem escolhida."));
    reader.readAsDataURL(file);
  });
}
async function compressBannerImage(file) {
  const sourceLimit = 32 * 1024 * 1024;
  const requestSafeLimit = 2.8 * 1024 * 1024;
  if (file.size > sourceLimit) throw new Error("A imagem original precisa ter até 32 MB para ser preparada.");
  if (file.size <= 2.5 * 1024 * 1024) return file;

  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("Não consegui preparar essa imagem. Escolha um arquivo JPG, PNG, WebP ou AVIF."); }
  try {
    let scale = Math.min(1, 2400 / bitmap.width, 2400 / bitmap.height);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Não consegui preparar a imagem do banner.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.9, 0.84, 0.78]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", quality));
        if (!blob) throw new Error("Não consegui compactar a imagem do banner.");
        if (blob.size <= requestSafeLimit) {
          const type = blob.type || "image/png";
          const extension = type === "image/png" ? "png" : type === "image/jpeg" ? "jpg" : "webp";
          const baseName = file.name.replace(/\.[^.]+$/, "") || "banner";
          return new File([blob], `${baseName}.${extension}`, { type, lastModified: file.lastModified });
        }
      }
      scale *= 0.82;
    }
    throw new Error("A imagem continuou muito pesada após a otimização. Reduza as dimensões e tente novamente.");
  } finally { bitmap.close?.(); }
}
async function uploadImage(file, { forBanner = false } = {}) {
  if (!file || !file.size) return "";
  const uploadFile = forBanner ? await compressBannerImage(file) : file;
  if (!forBanner && uploadFile.size > 6 * 1024 * 1024) throw new Error("A imagem precisa ter até 6 MB.");
  const dataUrl = await readFileAsDataUrl(uploadFile);
  const result = await api("/api/admin/assets", { method: "POST", body: JSON.stringify({ name: uploadFile.name, contentType: uploadFile.type, base64: dataUrl }) });
  return result.imageUrl;
}
function openProductEditor(product = null) {
  productForm.reset();
  editingId = product?.id || null;
  editingImageUrl = product?.imageUrl || "";
  $("#productFormTitle").textContent = product ? "Editar produto" : "Novo produto";
  for (const [key, value] of Object.entries({
    id: product?.id || "", name: product?.name || "", category: product?.category || "booster", categoryLabel: product?.categoryLabel || "",
    catalogSection: product?.catalogSection || "produtos", language: product?.language || "", collectionId: product?.collectionId || "", condition: product?.condition || "", description: product?.description || "", price: product?.price ?? "", stock: product?.stock ?? "", tag: product?.tag || "", tagType: product?.tagType || "",
    weight: product?.shipping?.weight ?? "0.08", width: product?.shipping?.width ?? "11", height: product?.shipping?.height ?? "17", length: product?.shipping?.length ?? "3"
  })) productForm.elements.namedItem(key).value = value;
  productForm.elements.namedItem("active").checked = product?.active !== false;
  productForm.elements.namedItem("isNew").checked = Boolean(product?.isNew);
  productForm.elements.namedItem("id").readOnly = Boolean(product);
  const preview = $("#productPreview");
  preview.hidden = !editingImageUrl;
  if (editingImageUrl) preview.src = editingImageUrl;
  productDialog.showModal();
}
function setBusy(button, busy, label = "Salvando…") {
  button.disabled = busy;
  if (busy) { button.dataset.originalText = button.textContent; button.textContent = label; }
  else if (button.dataset.originalText) { button.textContent = button.dataset.originalText; delete button.dataset.originalText; }
}

$("#loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!supabase) return;
  const button = event.currentTarget.querySelector("button[type=submit]");
  const form = new FormData(event.currentTarget);
  try {
    setBusy(button, true, "Verificando…");
    const { data, error } = await supabase.auth.signInWithPassword({ email: form.get("email"), password: form.get("password") });
    if (error) throw error;
    session = data.session;
    await showDashboard();
  } catch (error) { flash(error.message, true, loginMessage); }
  finally { setBusy(button, false); }
});
$("#signOut").addEventListener("click", async () => {
  if (supabase) await supabase.auth.signOut();
  session = null;
  showLogin("Você saiu do painel.");
});
$("#newProduct").addEventListener("click", () => openProductEditor());
$("#closeProduct").addEventListener("click", () => productDialog.close());
$("#cancelProduct").addEventListener("click", () => productDialog.close());
productDialog.addEventListener("click", event => { if (event.target === productDialog) productDialog.close(); });
productForm.elements.namedItem("name").addEventListener("input", event => {
  if (!editingId && !productForm.elements.namedItem("id").value) productForm.elements.namedItem("id").value = slugify(event.target.value);
});
productForm.elements.namedItem("image").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  const preview = $("#productPreview");
  if (!file) { preview.hidden = !editingImageUrl; return; }
  preview.src = await readFileAsDataUrl(file);
  preview.hidden = false;
});
productForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const form = new FormData(event.currentTarget);
  try {
    setBusy(button, true, "Salvando produto…");
    const imageUrl = (await uploadImage(form.get("image"))) || editingImageUrl;
    const payload = {
      id: slugify(form.get("id")), name: String(form.get("name")).trim(), category: form.get("category"), categoryLabel: String(form.get("categoryLabel")).trim(),
      collectionId: form.get("collectionId"), catalogSection: form.get("catalogSection"), language: form.get("language"), condition: form.get("condition"), isNew: form.get("isNew") === "on", description: form.get("description"), price: Number(form.get("price")), stock: form.get("stock") === "" ? null : Number(form.get("stock")), tag: form.get("tag"), tagType: form.get("tagType"),
      imageUrl, active: form.get("active") === "on", art: ["#b4a7f3", "#6b5bbb"], mark: "✦",
      shipping: { weight: Number(form.get("weight")), width: Number(form.get("width")), height: Number(form.get("height")), length: Number(form.get("length")) }
    };
    await api(editingId ? `/api/admin/products/${encodeURIComponent(editingId)}` : "/api/admin/products", { method: editingId ? "PUT" : "POST", body: JSON.stringify(payload) });
    productDialog.close();
    flash(editingId ? "Produto atualizado. A loja já pode mostrar as alterações." : "Produto adicionado ao catálogo.");
    await loadProducts();
  } catch (error) { flash(error.message, true); }
  finally { setBusy(button, false); }
});
$("#productList").addEventListener("click", async event => {
  const edit = event.target.closest("[data-edit-product]");
  const remove = event.target.closest("[data-delete-product]");
  const saveStock = event.target.closest("[data-save-stock]");
  if (edit) {
    const product = products.find(item => item.id === edit.dataset.editProduct);
    if (product) openProductEditor(product);
  }
  if (remove) {
    const product = products.find(item => item.id === remove.dataset.deleteProduct);
    if (!product || !window.confirm(`Excluir “${product.name}” do catálogo?`)) return;
    try { await api(`/api/admin/products/${encodeURIComponent(product.id)}`, { method: "DELETE" }); flash("Produto removido da loja."); await loadProducts(); }
    catch (error) { flash(error.message, true); }
  }
  if (saveStock) {
    const id = saveStock.dataset.saveStock;
    const input = $(`[data-stock-input="${CSS.escape(id)}"]`);
    const stock = input.value === "" ? null : Number(input.value);
    if (stock !== null && (!Number.isInteger(stock) || stock < 0)) return flash("O estoque precisa ser um número inteiro igual ou maior que zero.", true);
    try { await api(`/api/admin/products/${encodeURIComponent(id)}/stock`, { method: "PUT", body: JSON.stringify({ stock }) }); flash("Quantidade atualizada."); await loadProducts(); }
    catch (error) { flash(error.message, true); }
  }
});

collectionForm.elements.namedItem("name").addEventListener("input", event => {
  if (!collectionSlugIsManual) collectionForm.elements.namedItem("slug").value = slugify(event.target.value);
});
collectionForm.elements.namedItem("slug").addEventListener("input", () => { collectionSlugIsManual = true; });
$("#cancelCollectionEdit").addEventListener("click", () => {
  collectionForm.reset();
  collectionForm.elements.namedItem("collectionId").value = "";
  editingCollectionImageUrl = "";
  $("#collectionPreview").hidden = true;
  $("#collectionFormTitle").textContent = "Criar coleção";
  $("#cancelCollectionEdit").hidden = true;
  collectionSlugIsManual = false;
});
collectionForm.addEventListener("submit", async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const id = String(form.get("collectionId") || "");
  const payload = { name: form.get("name"), slug: slugify(form.get("slug")), description: form.get("description"), code: form.get("setCode"), language: form.get("language"), releaseYear: form.get("releaseYear"), releaseDate: form.get("releaseDate"), cardCount: form.get("cardCount"), active: form.get("active") === "on" };
  const button = event.currentTarget.querySelector('button[type="submit"]');
  try {
    setBusy(button, true, "Salvando coleção…");
    payload.imageUrl = (await uploadImage(form.get("image"))) || editingCollectionImageUrl;
    await api(id ? `/api/admin/collections/${encodeURIComponent(id)}` : "/api/admin/collections", { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
    collectionForm.reset();
    collectionForm.elements.namedItem("collectionId").value = "";
    editingCollectionImageUrl = "";
    $("#collectionPreview").hidden = true;
    $("#collectionFormTitle").textContent = "Criar coleção";
    $("#cancelCollectionEdit").hidden = true;
    collectionSlugIsManual = false;
    flash(id ? "Coleção alterada." : "Coleção criada.");
    await loadCollections();
    await Promise.all([loadProducts(), loadBanners()]);
  } catch (error) { flash(error.message, true); }
  finally { setBusy(button, false); }
});
$("#collectionList").addEventListener("click", async event => {
  const edit = event.target.closest("[data-edit-collection]");
  const remove = event.target.closest("[data-delete-collection]");
  if (edit) {
    const collection = collections.find(item => item.id === edit.dataset.editCollection);
    if (!collection) return;
    collectionForm.elements.namedItem("collectionId").value = collection.id;
    collectionForm.elements.namedItem("name").value = collection.name;
    collectionForm.elements.namedItem("slug").value = collection.slug;
    collectionForm.elements.namedItem("description").value = collection.description || "";
    collectionForm.elements.namedItem("setCode").value = collection.code || "";
    collectionForm.elements.namedItem("language").value = collection.language || "";
    collectionForm.elements.namedItem("releaseYear").value = collection.releaseYear || "";
    collectionForm.elements.namedItem("releaseDate").value = collection.releaseDate || "";
    collectionForm.elements.namedItem("cardCount").value = collection.cardCount ?? "";
    collectionForm.elements.namedItem("active").checked = collection.active;
    editingCollectionImageUrl = collection.imageUrl || "";
    const preview = $("#collectionPreview");
    preview.hidden = !editingCollectionImageUrl;
    if (editingCollectionImageUrl) preview.src = editingCollectionImageUrl;
    $("#collectionFormTitle").textContent = "Alterar coleção";
    $("#cancelCollectionEdit").hidden = false;
    collectionSlugIsManual = false;
    collectionForm.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  if (remove) {
    const collection = collections.find(item => item.id === remove.dataset.deleteCollection);
    if (!collection || !window.confirm(`Excluir “${collection.name}”? Os produtos e banners ficam sem coleção, mas não serão apagados.`)) return;
    try { await api(`/api/admin/collections/${encodeURIComponent(collection.id)}`, { method: "DELETE" }); flash("Coleção removida. Produtos e banners foram mantidos."); await loadCollections(); await Promise.all([loadProducts(), loadBanners()]); }
    catch (error) { flash(error.message, true); }
  }
});

collectionForm.elements.namedItem("image").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  const preview = $("#collectionPreview");
  if (!file) { preview.hidden = !editingCollectionImageUrl; return; }
  preview.src = await readFileAsDataUrl(file);
  preview.hidden = false;
});

bannerForm.elements.namedItem("image").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  const preview = $("#bannerPreview");
  if (!file) { preview.hidden = true; return; }
  preview.src = await readFileAsDataUrl(file);
  preview.hidden = false;
});
bannerForm.elements.namedItem("mobileImage").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  const preview = $("#mobileBannerPreview");
  if (!file) { preview.hidden = true; return; }
  preview.src = await readFileAsDataUrl(file);
  preview.hidden = false;
});
bannerForm.elements.namedItem("mobileImageEnabled").addEventListener("change", event => {
  $("#mobileBannerFields").hidden = !event.target.checked;
});
$("#cancelBannerEdit").addEventListener("click", () => {
  bannerForm.reset();
  bannerForm.elements.namedItem("bannerId").value = "";
  editingBannerId = null;
  editingBannerImageUrl = "";
  editingMobileBannerImageUrl = "";
  $("#bannerPreview").hidden = true;
  $("#mobileBannerPreview").hidden = true;
  $("#mobileBannerFields").hidden = true;
  $("#bannerForm").querySelector("h3").textContent = "Adicionar banner";
  bannerForm.querySelector('button[type="submit"]').innerHTML = "Adicionar banner <span>→</span>";
  $("#cancelBannerEdit").hidden = true;
});
bannerForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const form = new FormData(event.currentTarget);
  try {
    setBusy(button, true, "Salvando banner…");
    const imageUrl = (await uploadImage(form.get("image"), { forBanner: true })) || editingBannerImageUrl;
    if (!imageUrl) throw new Error("Escolha a imagem do banner.");
    const mobileImageEnabled = form.get("mobileImageEnabled") === "on";
    const mobileImageUrl = mobileImageEnabled ? (await uploadImage(form.get("mobileImage"), { forBanner: true }) || editingMobileBannerImageUrl) : "";
    if (mobileImageEnabled && !mobileImageUrl) throw new Error("Escolha a imagem para celular ou desmarque essa opção.");
    const payload = { title: form.get("title"), altText: form.get("altText"), imageUrl, mobileImageUrl, linkUrl: form.get("linkUrl"), collectionId: form.get("collectionId"), active: form.get("active") === "on", sortOrder: banners.length * 10 + 10 };
    await api(editingBannerId ? `/api/admin/banners/${encodeURIComponent(editingBannerId)}` : "/api/admin/banners", { method: editingBannerId ? "PUT" : "POST", body: JSON.stringify(payload) });
    bannerForm.reset();
    bannerForm.elements.namedItem("bannerId").value = "";
    editingBannerId = null;
    editingBannerImageUrl = "";
    editingMobileBannerImageUrl = "";
    $("#bannerForm").querySelector("h3").textContent = "Adicionar banner";
    button.innerHTML = "Adicionar banner <span>→</span>";
    $("#cancelBannerEdit").hidden = true;
    $("#bannerPreview").hidden = true;
    $("#mobileBannerPreview").hidden = true;
    $("#mobileBannerFields").hidden = true;
    flash("Banner salvo na página inicial.");
    await loadBanners();
  } catch (error) { flash(error.message, true); }
  finally { setBusy(button, false); if (!editingBannerId) button.innerHTML = "Adicionar banner <span>→</span>"; }
});
$("#bannerList").addEventListener("click", async event => {
  const edit = event.target.closest("[data-edit-banner]");
  const toggle = event.target.closest("[data-toggle-banner]");
  const remove = event.target.closest("[data-delete-banner]");
  if (edit) {
    const banner = banners.find(item => item.id === edit.dataset.editBanner);
    if (!banner) return;
    editingBannerId = banner.id;
    editingBannerImageUrl = banner.image_url;
    editingMobileBannerImageUrl = banner.mobile_image_url || "";
    for (const [key, value] of Object.entries({ title: banner.title, altText: banner.alt_text || "", linkUrl: banner.link_url || "/catalogo", collectionId: banner.collection_id || "" })) bannerForm.elements.namedItem(key).value = value;
    bannerForm.elements.namedItem("bannerId").value = banner.id;
    bannerForm.elements.namedItem("active").checked = banner.is_active;
    bannerForm.elements.namedItem("mobileImageEnabled").checked = Boolean(editingMobileBannerImageUrl);
    $("#mobileBannerFields").hidden = !editingMobileBannerImageUrl;
    $("#bannerPreview").src = banner.image_url;
    $("#bannerPreview").hidden = false;
    if (editingMobileBannerImageUrl) {
      $("#mobileBannerPreview").src = editingMobileBannerImageUrl;
      $("#mobileBannerPreview").hidden = false;
    } else {
      $("#mobileBannerPreview").hidden = true;
    }
    $("#bannerForm").querySelector("h3").textContent = "Alterar banner";
    bannerForm.querySelector('button[type="submit"]').innerHTML = "Salvar alterações <span>→</span>";
    $("#cancelBannerEdit").hidden = false;
    bannerForm.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  if (toggle) {
    const banner = banners.find(item => item.id === toggle.dataset.toggleBanner);
    if (!banner) return;
    try { await api(`/api/admin/banners/${encodeURIComponent(banner.id)}`, { method: "PUT", body: JSON.stringify({ active: banner.is_active === false }) }); flash("Banner atualizado."); await loadBanners(); }
    catch (error) { flash(error.message, true); }
  }
  if (remove) {
    const banner = banners.find(item => item.id === remove.dataset.deleteBanner);
    if (!banner || !window.confirm(`Excluir o banner “${banner.title}”?`)) return;
    try { await api(`/api/admin/banners/${encodeURIComponent(banner.id)}`, { method: "DELETE" }); flash("Banner removido."); await loadBanners(); }
    catch (error) { flash(error.message, true); }
  }
});

initialize();
