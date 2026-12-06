const supabaseSdkUrl = "https://esm.sh/@supabase/supabase-js@2";
let supabase = null;
let session = null;
let currentUser = null;
let activeFilter = "todos";
let activeCollectionId = "";
let activeProductCategory = "";
let activeLanguage = "";
let collections = [];
let onlyAvailable = false;
let priceFloor = null;
let priceCeiling = null;
let currentDetailProduct = null;
let products = [];
let storeDataLoaded = false;
let storeDataFailed = false;
let collectionsDataFailed = false;
let sortMode = "recent";
let currentPage = 1;
const pageSize = 24;
let shippingQuote = null;
let selectedShipping = null;
let quotedPostalCode = "";
let toastTimer;

const cart = loadCart();
const grid = document.querySelector("#productGrid");
const searchInput = document.querySelector("#searchInput");
const emptySearch = document.querySelector("#emptySearch");
const emptySearchDefaultMarkup = emptySearch.innerHTML;
const filterButtons = [...document.querySelectorAll(".filter-chip[data-filter]")];
const accountDialog = document.querySelector("#accountDialog");
const accountMessage = document.querySelector("#accountMessage");
const initialAuthCallback = new URLSearchParams(location.hash.replace(/^#/, ""));
const initialAuthQuery = new URLSearchParams(location.search);
const initialAuthError = initialAuthCallback.get("error_code") || initialAuthCallback.get("error") || initialAuthQuery.get("error_code") || initialAuthQuery.get("error") || "";
const initialAuthCallbackType = initialAuthCallback.get("type") || initialAuthQuery.get("type") || "";
const initialAuthCallbackCode = initialAuthQuery.has("code");
const catalogPage = location.pathname.replace(/\/$/, "") === "/catalogo";
const productPage = /^\/produto\/[a-z0-9-]+\/?$/i.test(location.pathname);
const collectionsPage = location.pathname.replace(/\/$/, "") === "/colecoes";
const collectionDetailRoute = location.pathname.match(/^\/colecao\/([^/]+)\/?$/i);
const collectionDetailPage = Boolean(collectionDetailRoute);
const homePage = !catalogPage && !productPage && !collectionsPage && !collectionDetailPage;
let customerView = "overview";
let profileTab = "dados";
let customerProfile = {};
let selectedCompanion = "litwick";
let collectionLanguageFilter = "";
let onlyCollectionsAvailable = false;
const companionOptions = {
  litwick: { name: "Litwick", image: "/litwick-pixel.png", alt: "Litwick, seu companheiro" },
  lampent: { name: "Lampent", image: "/lampent-pixel.png", alt: "Lampent, seu companheiro" },
  chandelure: { name: "Chandelure", image: "/chandelure-pixel.png", alt: "Chandelure, seu companheiro" }
};

function setPageVisibility() {
  const pathname = location.pathname.replace(/\/$/, "") || "/";
  const onCatalogPage = pathname === "/catalogo";
  const onProductPage = /^\/produto\/[a-z0-9-]+$/i.test(pathname);
  const onCollectionsPage = pathname === "/colecoes";
  const onCollectionDetailPage = /^\/colecao\/[^/]+$/i.test(pathname);
  const customerRoute = location.hash.startsWith("#minha-conta");
  const confirmationRoute = location.hash.startsWith("#email-confirmado");
  const checkoutRoute = location.hash.startsWith("#checkout");
  const overlayRoute = customerRoute || confirmationRoute || checkoutRoute;
  const homeRoute = !onCatalogPage && !onProductPage && !onCollectionsPage && !onCollectionDetailPage;
  document.body.classList.toggle("catalog-page", onCatalogPage && !overlayRoute);
  document.body.classList.toggle("collections-route", onCollectionsPage && !overlayRoute);
  document.body.classList.toggle("collection-detail-route", onCollectionDetailPage && !overlayRoute);
  document.body.classList.toggle("customer-route", customerRoute);
  document.body.classList.toggle("confirmation-route", confirmationRoute);
  document.body.classList.toggle("checkout-route", checkoutRoute);
  document.querySelector("#headerSearch").hidden = onProductPage || overlayRoute;
  document.querySelector("#catalogo").hidden = !onCatalogPage || overlayRoute;
  document.querySelector("#productDetailPage").hidden = !onProductPage || overlayRoute;
  document.querySelector("#customerPage").hidden = !customerRoute;
  document.querySelector("#emailConfirmationPage").hidden = !confirmationRoute;
  document.querySelector("#checkoutPage").hidden = !checkoutRoute;
  document.querySelector("#collectionsPage").hidden = !onCollectionsPage || overlayRoute;
  document.querySelector("#collectionDetailPage").hidden = !onCollectionDetailPage || overlayRoute;
  for (const selector of [".promo-carousel", ".benefits", ".home-showcases", ".collection-banner", ".about-strip"]) {
    const element = document.querySelector(selector);
    if (element) element.hidden = !homeRoute || overlayRoute;
  }
}

function loadCart() {
  try { return JSON.parse(localStorage.getItem("colecao-viva-cart") || "{}"); }
  catch { return {}; }
}
function saveCart() {
  try { localStorage.setItem("colecao-viva-cart", JSON.stringify(cart)); }
  catch { /* O carrinho permanece disponível nesta visita. */ }
}
function formatPrice(value) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(value) || 0);
}
function safeText(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function normalizeSlug(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
const productMenuCategories = {
  "booster-box": { title: "Booster Box", terms: ["booster box", "display box", "box de booster"] },
  "combo-de-booster": { title: "Combo de Booster", terms: ["combo", "kit de booster", "combo de booster"] },
  blister: { title: "Blister", terms: ["blister"] },
  latas: { title: "Latas", terms: ["lata", "latas", "tin box"] },
  "booster-avulso": { title: "Booster Avulso", terms: ["booster avulso", "booster avulso", "pack avulso"] },
  "colecoes-especiais": { title: "Coleções Especiais", terms: ["colecao especial", "colecoes especiais", "special collection"] },
  sleeves: { title: "Sleeves", terms: ["sleeve", "sleeves"] },
  "top-loaders": { title: "Top Loaders", terms: ["top loader", "toploader", "top loaders"] },
  "cases-magneticas": { title: "Cases Magnéticas", terms: ["case magnetica", "case magnetico", "magnetic case", "cases magneticas"] },
  "pastas-e-ficharios": { title: "Pastas e Fichários", terms: ["pasta", "fichario", "ficharios", "binder"] }
};
function productMatchesCategory(product, categorySlug) {
  const key = normalizeSlug(categorySlug);
  const category = productMenuCategories[key];
  const searchable = normalizeSlug(`${product.name} ${product.id} ${product.category} ${product.categoryLabel}`);
  if (category) return category.terms.some(term => searchable.includes(normalizeSlug(term))) || normalizeSlug(product.categoryLabel) === key;
  return normalizeSlug(product.categoryLabel) === key || normalizeSlug(product.category) === key;
}
function categoryTabIsActive(label) {
  if (!activeProductCategory) return false;
  const key = normalizeSlug(activeProductCategory);
  const tab = normalizeSlug(label);
  if (tab === key) return true;
  const category = productMenuCategories[key];
  if (!category) return false;
  return products.some(product => productMatchesCategory(product, key) && normalizeSlug(product.categoryLabel) === tab);
}
function productCard(product) {
  const badge = product.tag ? `<span class="product-badge ${product.tagType ? `badge-${product.tagType}` : ""}">${safeText(product.tag)}</span>` : "";
  const noStock = product.stock !== null && Number(product.stock) <= 0;
  const stockLabel = product.stock === null || product.stock === undefined ? "" : noStock ? '<small class="stock-status is-empty">Esgotado</small>' : `<small class="stock-status">${Number(product.stock)} em estoque</small>`;
  const artClass = product.imageUrl ? "product-art has-photo" : "product-art";
  const image = product.imageUrl ? `<img class="product-photo" src="${safeText(product.imageUrl)}" alt="Foto de ${safeText(product.name)}" loading="lazy" />` : `<span class="art-glow"></span><div class="product-object"><span class="object-kind">AKARI CARDS</span><b class="object-mark">${safeText(product.mark)}</b><span class="object-name">${safeText(product.name.split(" · ")[0].toUpperCase())}</span><small class="object-kind">SÉRIE 01</small></div>`;
  const productHref = `/produto/${encodeURIComponent(product.id)}`;
  const condition = product.catalogSection === "avulsas" && product.condition ? `<small class="product-condition">Condição declarada: ${safeText(product.condition)}</small>` : "";
  const language = ({ ja: "🇯🇵", pt: "🇧🇷", zh: "🇨🇳" })[product.language] || "";
  return `<article class="product-card"><a class="${artClass} product-art-link" href="${productHref}" aria-label="Ver ${safeText(product.name)}" style="--art-a:${safeText(product.art?.[0] || "#b4a7f3")};--art-b:${safeText(product.art?.[1] || "#6b5bbb")}">${badge}${image}<span class="brilho-holo" aria-hidden="true"></span><span class="product-open-label">Ver produto ↗</span></a><div class="product-info"><span class="product-category">${safeText(product.categoryLabel)}${language ? ` <span class="product-language-flag" aria-label="Idioma do item">${language}</span>` : ""}</span><h3 class="product-name"><a class="product-title-link" href="${productHref}">${safeText(product.name)}</a></h3>${condition}<div class="product-bottom"><div class="product-price">${formatPrice(product.price)}<small>ou em até 3x no cartão</small>${stockLabel}</div><button class="add-button" type="button" data-add="${safeText(product.id)}" aria-label="Adicionar ${safeText(product.name)} à sacola" ${noStock ? "disabled" : ""}>${noStock ? "Esgotado" : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.1 11.1a2 2 0 0 0 2 1.6h8.7a2 2 0 0 0 1.9-1.4L22 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg> Adicionar'}</button></div></div></article>`;
}
function renderProducts() {
  if (!storeDataLoaded) {
    grid.innerHTML = '<p class="store-data-state" role="status">Carregando catálogo e estoque atualizados…</p>';
    document.querySelector("#emptySearch").hidden = true;
    document.querySelector("#resultCount").textContent = "Atualizando catálogo…";
    document.querySelector("#sidebarProductCount").textContent = "…";
    document.querySelector("#homeCatalogCount").textContent = "";
    renderHomeSections();
    return;
  }
  const query = `${searchInput.value} ${document.querySelector("#catalogSearchInput").value}`.trim().toLocaleLowerCase("pt-BR");
  const collectionFilter = document.querySelector("#collectionFilterSelect").value || activeCollectionId;
  let visible = products.filter(product => {
    const matchesCategory = activeFilter === "todos" || (activeFilter === "novidades" ? product.isNew : ["produtos", "avulsas", "protecao"].includes(activeFilter) ? product.catalogSection === activeFilter : product.category === activeFilter);
    const matchesCollection = !collectionFilter || product.collectionId === collectionFilter;
    const matchesSearch = !query || `${product.name} ${product.categoryLabel}`.toLocaleLowerCase("pt-BR").includes(query);
    const matchesPrice = (priceFloor === null || Number(product.price) >= priceFloor) && (priceCeiling === null || Number(product.price) <= priceCeiling);
    const matchesAvailability = !onlyAvailable || product.stock === null || product.stock === undefined || Number(product.stock) > 0;
    const matchesProductCategory = !activeProductCategory || productMatchesCategory(product, activeProductCategory);
    const matchesLanguage = !activeLanguage || product.language === activeLanguage;
    return product.active !== false && matchesCategory && matchesCollection && matchesSearch && matchesPrice && matchesAvailability && matchesProductCategory && matchesLanguage;
  });
  if (sortMode === "price-asc") visible = [...visible].sort((a, b) => a.price - b.price);
  else if (sortMode === "price-desc") visible = [...visible].sort((a, b) => b.price - a.price);
  else if (sortMode === "recent") visible = [...visible].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || Number(b.sortOrder || 0) - Number(a.sortOrder || 0));
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  currentPage = Math.min(currentPage, pageCount);
  grid.innerHTML = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(productCard).join("");
  document.querySelector("#emptySearch").hidden = visible.length > 0;
  emptySearch.innerHTML = storeDataFailed && visible.length === 0
    ? '<span>✧</span><strong>Não foi possível carregar o estoque.</strong><p>Atualize a página para tentar novamente. Não exibimos produtos de demonstração.</p>'
    : activeCollectionId.startsWith("missing:")
      ? `<span>✧</span><strong>${collectionsDataFailed ? "Não foi possível carregar esta coleção." : "Coleção não encontrada."}</strong><p>${collectionsDataFailed ? "Atualize a página para tentar novamente." : "Confira o banner ou escolha outra coleção."}</p>`
      : emptySearchDefaultMarkup;
  document.querySelector("#resultCount").textContent = `${visible.length} ${visible.length === 1 ? "produto" : "produtos"}`;
  document.querySelector("#sidebarProductCount").textContent = visible.length;
  document.querySelector("#homeCatalogCount").textContent = `(${products.filter(product => product.active !== false).length})`;
  renderCategoryTabs();
  renderPagination(visible.length, pageCount);
  renderHomeSections();
}
function renderCategoryTabs() {
  const holder = document.querySelector("#categoryTabs");
  const matchesSection = product => activeFilter === "todos" || (activeFilter === "novidades" ? product.isNew : product.catalogSection === activeFilter);
  const options = new Map();
  products.filter(product => product.active !== false && matchesSection(product)).forEach(product => {
    const name = product.categoryLabel || product.category;
    if (name) options.set(name, (options.get(name) || 0) + 1);
  });
  const total = products.filter(product => product.active !== false && matchesSection(product)).length;
  holder.innerHTML = `<button class="catalog-category-tab ${activeProductCategory ? "" : "is-active"}" type="button" data-product-category="" aria-pressed="${!activeProductCategory}">Tudo <span>${total}</span></button>${[...options].map(([name, count]) => `<button class="catalog-category-tab ${categoryTabIsActive(name) ? "is-active" : ""}" type="button" data-product-category="${safeText(name)}" aria-pressed="${categoryTabIsActive(name)}">${safeText(name)} <span>${count}</span></button>`).join("")}`;
}
function renderPagination(total, pageCount) {
  const holder = document.querySelector("#catalogPagination");
  if (pageCount <= 1) { holder.innerHTML = ""; return; }
  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
  holder.innerHTML = `<button class="pagination-arrow" type="button" data-page="${Math.max(1, currentPage - 1)}" aria-label="Página anterior" ${currentPage === 1 ? "disabled" : ""}>‹</button>${pages.map(page => `<button class="pagination-number ${page === currentPage ? "is-active" : ""}" type="button" data-page="${page}" aria-current="${page === currentPage ? "page" : "false"}">${page}</button>`).join("")}<button class="pagination-arrow" type="button" data-page="${Math.min(pageCount, currentPage + 1)}" aria-label="Próxima página" ${currentPage === pageCount ? "disabled" : ""}>›</button><small>Página ${currentPage} de ${pageCount} · ${total} produtos</small>`;
}
function renderHomeSections() {
  const sections = [
    ["novidades", "#homeNovidades", product => product.isNew],
    ["avulsas", "#homeAvulsas", product => product.catalogSection === "avulsas"],
    ["protecao", "#homeProtecao", product => product.catalogSection === "protecao"],
    ["explorar", "#homeExplorar", product => product.catalogSection === "produtos"]
  ];
  for (const [name, selector, predicate] of sections) {
    const items = products.filter(product => predicate(product) && product.active !== false);
    const emptyMessages = {
      novidades: "Novidades em breve. Estamos preparando novos achados para você.",
      avulsas: "Nenhuma carta avulsa disponível neste momento.",
      protecao: "Novos itens para proteger sua coleção chegam em breve.",
      explorar: "Novos produtos estarão disponíveis em breve."
    };
    document.querySelector(selector).innerHTML = !storeDataLoaded
      ? '<p class="showcase-empty-state store-loading-message" role="status">Carregando catálogo e estoque…</p>'
      : storeDataFailed && !items.length
        ? '<p class="showcase-empty-state" role="status">Não foi possível carregar o estoque agora. Atualize a página para tentar novamente.</p>'
        : items.length
      ? items.map(productCard).join("")
      : `<p class="showcase-empty-state">${emptyMessages[name]}</p>`;
    document.querySelector(`[data-home-section="${name}"]`).hidden = false;
    const nextButton = document.querySelector(`[data-showcase-next="${selector.slice(1)}"]`);
    const visibleCards = window.matchMedia("(max-width: 680px)").matches ? 2 : selector === "#homeAvulsas" ? 5 : 4;
    if (nextButton) nextButton.hidden = items.length <= visibleCards;
  }
}
function renderCollectionFilters() {
  const select = document.querySelector("#collectionFilterSelect");
  const selected = activeCollectionId || select.value;
  select.innerHTML = `<option value="">Todas as coleções</option>${collections.map(collection => `<option value="${safeText(collection.id)}">${safeText(collection.name)}</option>`).join("")}`;
  select.value = collections.some(collection => collection.id === selected) ? selected : "";
}
function collectionYear(collection) {
  return Number(collection.releaseYear) || (collection.releaseDate ? Number(String(collection.releaseDate).slice(0, 4)) : 0);
}
function collectionProducts(collection) {
  return products.filter(product => product.collectionId === collection.id && product.active !== false);
}
function collectionIsForSale(collection) {
  return collectionProducts(collection).some(product => product.stock === null || product.stock === undefined || Number(product.stock) > 0);
}
function formatCollectionDate(value) {
  if (!value) return "";
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric" }).format(date).replace(" de ", " · ");
}
function collectionCard(collection) {
  const items = collectionProducts(collection);
  const count = collection.cardCount === null || collection.cardCount === undefined ? `${items.length} ${items.length === 1 ? "produto" : "produtos"}` : `${Number(collection.cardCount)} ${Number(collection.cardCount) === 1 ? "carta" : "cartas"}`;
  const art = collection.imageUrl
    ? `<img src="${safeText(collection.imageUrl)}" alt="" loading="lazy" />`
    : `<span class="collection-art-placeholder">${safeText(collection.name)}</span>`;
  const meta = [collection.code, formatCollectionDate(collection.releaseDate) || collectionYear(collection) || ""].filter(Boolean).join(" · ");
  return `<a class="collection-card" href="/colecao/${encodeURIComponent(collection.slug)}"><span class="collection-card-art">${art}${collectionIsForSale(collection) ? '<span class="collection-sale-badge">À venda</span>' : ""}</span><span class="collection-card-info">${meta ? `<small class="collection-card-meta">${safeText(meta)}</small>` : ""}<strong>${safeText(collection.name)}</strong><small>${safeText(count)}</small></span></a>`;
}
function renderCollectionsPage() {
  const holder = document.querySelector("#collectionYearGroups");
  if (!storeDataLoaded) {
    document.querySelector("#collectionsCount").textContent = "Carregando…";
    holder.innerHTML = '<div class="collections-empty" role="status"><strong>Carregando coleções…</strong></div>';
    return;
  }
  if (collectionsDataFailed) {
    document.querySelector("#collectionsCount").textContent = "";
    holder.innerHTML = '<div class="collections-empty" role="alert"><strong>Não foi possível carregar as coleções.</strong><p>Atualize a página para tentar novamente.</p></div>';
    return;
  }
  const languages = new Map([["", collections.length], ["pt", 0], ["en", 0], ["ja", 0], ["zh", 0]]);
  for (const collection of collections) if (languages.has(collection.language)) languages.set(collection.language, languages.get(collection.language) + 1);
  document.querySelectorAll("[data-collection-language]").forEach(button => {
    const language = button.dataset.collectionLanguage;
    button.classList.toggle("is-active", collectionLanguageFilter === language);
    button.setAttribute("aria-pressed", String(collectionLanguageFilter === language));
    const count = button.querySelector("span");
    if (count) count.textContent = languages.get(language) || 0;
  });
  document.querySelector("#onlyCollectionsAvailable").checked = onlyCollectionsAvailable;
  let visible = collections.filter(collection => !collectionLanguageFilter || collection.language === collectionLanguageFilter);
  if (onlyCollectionsAvailable) visible = visible.filter(collectionIsForSale);
  document.querySelector("#collectionsCount").textContent = `${visible.length} ${visible.length === 1 ? "coleção" : "coleções"}`;
  if (!collections.length) {
    holder.innerHTML = '<div class="collections-empty"><strong>Ainda não há coleções cadastradas.</strong><p>As coleções adicionadas pelo painel da loja aparecerão aqui.</p></div>';
    return;
  }
  if (!visible.length) {
    holder.innerHTML = '<div class="collections-empty"><strong>Nenhuma coleção encontrada com esses filtros.</strong><p>Experimente outro idioma ou desative o filtro de disponibilidade.</p></div>';
    return;
  }
  const groups = new Map();
  visible.sort((a, b) => collectionYear(b) - collectionYear(a) || Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || a.name.localeCompare(b.name, "pt-BR"));
  for (const collection of visible) {
    const year = collectionYear(collection) || "Outras coleções";
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(collection);
  }
  holder.innerHTML = [...groups].map(([year, entries]) => `<section class="collection-year-group"><div class="collection-year-heading"><span>${safeText(year)}</span><i></i></div><div class="collection-card-grid">${entries.map(collectionCard).join("")}</div></section>`).join("");
}
function renderCollectionDetail() {
  if (!collectionDetailRoute) return;
  const slug = decodeURIComponent(collectionDetailRoute[1]);
  const collection = collections.find(item => item.slug === slug);
  const title = document.querySelector("#collectionDetailTitle");
  if (!storeDataLoaded) {
    title.textContent = "Carregando coleção…";
    document.querySelector("#collectionDetailBreadcrumb").textContent = "Carregando…";
    document.querySelector("#collectionDetailDescription").textContent = "";
    document.querySelector("#collectionDetailMeta").textContent = "";
    document.querySelector("#collectionDetailArt").innerHTML = "";
    document.querySelector("#collectionDetailProductCount").textContent = "";
    document.querySelector("#collectionDetailProducts").innerHTML = "";
    return;
  }
  if (collectionsDataFailed) {
    title.textContent = "Não foi possível carregar a coleção";
    document.querySelector("#collectionDetailBreadcrumb").textContent = "";
    document.querySelector("#collectionDetailDescription").textContent = "Atualize a página para tentar novamente.";
    document.querySelector("#collectionDetailMeta").textContent = "";
    document.querySelector("#collectionDetailArt").innerHTML = "";
    document.querySelector("#collectionDetailProductCount").textContent = "";
    document.querySelector("#collectionDetailProducts").innerHTML = "";
    return;
  }
  if (!collection) {
    title.textContent = "Coleção não encontrada";
    document.querySelector("#collectionDetailBreadcrumb").textContent = "Não encontrada";
    document.querySelector("#collectionDetailDescription").textContent = "Esta coleção pode estar oculta ou ainda não ter sido cadastrada.";
    document.querySelector("#collectionDetailMeta").textContent = "";
    document.querySelector("#collectionDetailArt").innerHTML = "";
    document.querySelector("#collectionDetailProductCount").textContent = "";
    document.querySelector("#collectionDetailProducts").innerHTML = "";
    return;
  }
  const items = collectionProducts(collection);
  document.querySelector("#collectionDetailBreadcrumb").textContent = collection.name;
  title.textContent = collection.name;
  document.querySelector("#collectionDetailDescription").textContent = collection.description || "Explore as cartas e produtos desta coleção.";
  const meta = [collection.code, collection.language ? ({ pt: "Português", en: "Inglês", ja: "Japonês", zh: "Chinês" })[collection.language] : "", formatCollectionDate(collection.releaseDate) || collectionYear(collection) || ""].filter(Boolean).join(" · ");
  document.querySelector("#collectionDetailMeta").textContent = meta;
  document.querySelector("#collectionDetailArt").innerHTML = collection.imageUrl ? `<img src="${safeText(collection.imageUrl)}" alt="Arte de ${safeText(collection.name)}" />` : `<span class="collection-art-placeholder">${safeText(collection.name)}</span>`;
  document.querySelector("#collectionDetailProductCount").textContent = `${items.length} ${items.length === 1 ? "produto" : "produtos"}`;
  document.querySelector("#collectionDetailProducts").innerHTML = items.length ? items.map(productCard).join("") : '<div class="collections-empty"><strong>Nenhum produto vinculado ainda.</strong><p>Associe produtos a esta coleção no painel administrativo para exibi-los aqui.</p></div>';
}
function setCollection(collectionId) {
  activeCollectionId = collectionId;
  activeFilter = "todos";
  activeProductCategory = "";
  currentPage = 1;
  filterButtons.forEach(button => {
    const active = button.dataset.filter === "todos";
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelector("#collectionFilterSelect").value = collectionId;
  renderCollectionFilters();
  renderProducts();
}
function setCatalogCategory(categorySlug) {
  const key = normalizeSlug(categorySlug);
  if (!productMenuCategories[key] && !products.some(product => normalizeSlug(product.categoryLabel) === key)) return;
  const matchingProduct = products.find(product => productMatchesCategory(product, key));
  activeFilter = matchingProduct?.catalogSection || "todos";
  activeCollectionId = "";
  activeProductCategory = key;
  currentPage = 1;
  filterButtons.forEach(button => {
    const active = button.dataset.filter === activeFilter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelector("#collectionFilterSelect").value = "";
  renderCollectionFilters();
  renderProducts();
}
function renderProductDetail() {
  const productPath = location.pathname.match(/^\/produto\/([a-z0-9-]+)\/?$/i);
  if (!productPath) return;
  const page = document.querySelector("#productDetailPage");
  page.hidden = false;
  for (const selector of [".promo-carousel", ".benefits", ".home-showcases", "#catalogo", ".collection-banner", ".about-strip"]) {
    const element = document.querySelector(selector);
    if (element) element.hidden = true;
  }
  if (!storeDataLoaded) {
    document.querySelector("#detailName").textContent = "Carregando produto…";
    document.querySelector("#detailCategory").textContent = "";
    document.querySelector("#detailPrice").textContent = "";
    document.querySelector("#detailDescription").textContent = "";
    document.querySelector("#detailMedia").innerHTML = '<span class="store-data-state" role="status">Buscando informações atualizadas…</span>';
    document.querySelector("#detailAdd").disabled = true;
    document.querySelector("#detailRelatedSection").hidden = true;
    return;
  }
  currentDetailProduct = products.find(product => product.id === decodeURIComponent(productPath[1])) || null;
  if (!currentDetailProduct) {
    document.querySelector("#detailName").textContent = storeDataFailed ? "Não foi possível carregar o produto" : "Produto não encontrado";
    document.querySelector("#detailCategory").textContent = "";
    document.querySelector("#detailDescription").textContent = storeDataFailed ? "Atualize a página para tentar novamente." : "Confira o catálogo para ver os produtos disponíveis.";
    document.querySelector("#detailMedia").innerHTML = "";
    document.querySelector("#detailSpecs").innerHTML = "";
    document.querySelector("#detailRelatedSection").hidden = true;
    document.querySelector("#detailAdd").disabled = true;
    return;
  }
  const product = currentDetailProduct;
  const collection = collections.find(item => item.id === product.collectionId);
  document.querySelector("#detailBreadcrumbName").textContent = product.name;
  const collectionLink = document.querySelector("#detailCollectionLink");
  collectionLink.textContent = collection?.name || "Catálogo";
  collectionLink.href = collection ? `/colecao/${encodeURIComponent(collection.slug)}` : "/catalogo";
  document.querySelector("#detailCategory").textContent = `${product.categoryLabel || "Produto"}${product.condition ? ` · Condição ${product.condition}` : ""}`;
  document.querySelector("#detailName").textContent = product.name;
  document.querySelector("#detailPrice").textContent = formatPrice(product.price);
  document.querySelector("#detailDescription").textContent = product.description || "Um item selecionado para completar sua coleção. Adicione à sacola para consultar o frete e o prazo de entrega.";
  document.title = `${product.name} | Akari Cards`;
  const metaDescription = document.querySelector('meta[name="description"]');
  if (metaDescription) metaDescription.content = product.description || `${product.name} — ${product.categoryLabel || "produto"} disponível na Akari Cards.`;
  const stock = product.stock;
  document.querySelector("#detailAvailability").textContent = stock === null || stock === undefined ? "Consulte disponibilidade" : stock > 0 ? `${stock} unidade(s) disponível(is)` : "Esgotado";
  const quantity = document.querySelector("#detailQuantity");
  quantity.max = stock === null || stock === undefined ? "30" : String(Math.max(1, stock));
  quantity.value = "1";
  const detailImage = product.imageUrl ? `<img src="${safeText(product.imageUrl)}" alt="Foto de ${safeText(product.name)}" />` : `<div class="detail-placeholder" style="--art-a:${safeText(product.art?.[0] || "#b4a7f3")};--art-b:${safeText(product.art?.[1] || "#6b5bbb")}"><span>${safeText(product.mark || "✦")}</span></div>`;
  document.querySelector("#detailMedia").innerHTML = detailImage;
  const languageLabels = { pt: "Português", en: "Inglês", ja: "Japonês", zh: "Chinês" };
  const rows = [
    ["Formato", safeText(product.categoryLabel || "Produto")],
    ["Coleção", collection ? `<a href="/colecao/${encodeURIComponent(collection.slug)}">${safeText(collection.name)} ›</a>` : "Sem coleção vinculada"],
    ...(languageLabels[product.language] ? [["Idioma", safeText(languageLabels[product.language])]] : []),
    ...(product.condition ? [["Condição", safeText(product.condition)]] : [])
  ];
  document.querySelector("#detailSpecs").innerHTML = rows.map(([label, value]) => `<div class="detail-spec-row"><dt>${label}</dt><dd>${value}</dd></div>`).join("");
  const addButton = document.querySelector("#detailAdd");
  addButton.disabled = Number(stock) === 0;
  addButton.textContent = Number(stock) === 0 ? "Esgotado" : "Adicionar à sacola ＋";
  const related = products.filter(item => item.id !== product.id && item.active !== false).sort((a, b) => {
    const score = item => Number(Boolean(collection && item.collectionId === collection.id)) * 2 + Number(item.catalogSection === product.catalogSection);
    return score(b) - score(a) || Number(b.sortOrder || 0) - Number(a.sortOrder || 0);
  }).slice(0, 4);
  const relatedSection = document.querySelector("#detailRelatedSection");
  relatedSection.hidden = related.length === 0;
  document.querySelector("#detailRelatedProducts").innerHTML = related.map(productCard).join("");
}
async function refreshStoreData() {
  const load = async (url, key) => {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`Falha ao carregar ${url}`);
    const result = await response.json();
    if (!Array.isArray(result[key])) throw new Error(`Resposta inválida em ${url}`);
    return result[key];
  };
  const bannerRequest = Promise.allSettled([
    load("/api/banners", "banners")
  ]);
  const [productResult, collectionResult] = await Promise.allSettled([
    load("/api/products", "products"),
    load("/api/collections", "collections")
  ]);
  storeDataFailed = productResult.status !== "fulfilled";
  collectionsDataFailed = collectionResult.status !== "fulfilled";
  products = storeDataFailed ? [] : productResult.value;
  collections = collectionsDataFailed ? [] : collectionResult.value;

  const params = new URLSearchParams(location.search);
  const requestedQuery = params.get("q") || "";
  if (catalogPage) {
    searchInput.value = requestedQuery;
    document.querySelector("#catalogSearchInput").value = requestedQuery;
  }
  const requestedSection = params.get("secao");
  if (catalogPage && ["todos", "produtos", "avulsas", "protecao", "novidades"].includes(requestedSection)) activeFilter = requestedSection;
  const requestedCollection = params.get("colecao");
  const collection = collections.find(item => item.slug === requestedCollection || item.id === requestedCollection);
  if (requestedCollection && catalogPage) {
    activeCollectionId = collection?.id || `missing:${requestedCollection}`;
    activeFilter = "todos";
    activeProductCategory = "";
  }
  const requestedCategory = params.get("categoria");
  if (requestedCategory && catalogPage) {
    const categoryKey = normalizeSlug(requestedCategory);
    if (productMenuCategories[categoryKey] || products.some(product => normalizeSlug(product.categoryLabel) === categoryKey)) {
      const matchingProduct = products.find(product => productMatchesCategory(product, categoryKey));
      activeFilter = matchingProduct?.catalogSection || "todos";
      activeCollectionId = "";
      activeProductCategory = categoryKey;
    }
  }
  filterButtons.forEach(button => {
    const active = button.dataset.filter === activeFilter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  currentPage = 1;
  storeDataLoaded = true;
  renderCollectionFilters();
  renderProducts();
  renderCart();
  renderProductDetail();
  renderCollectionsPage();
  renderCollectionDetail();

  const [bannerResult] = await bannerRequest;
  document.querySelectorAll("[data-fallback-banner], [data-banner-loading]").forEach(slide => slide.remove());
  slideElements = [...document.querySelectorAll(".promo-slide")];
  const bannersReady = bannerResult.status === "fulfilled" && !collectionsDataFailed;
  addManagedBanners(bannersReady ? bannerResult.value : []);
}
function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 3200);
}
function addToCart(product, quantity = 1) {
  if (!product) return;
  const nextQuantity = Number(cart[product.id] || 0) + Math.max(1, Math.floor(Number(quantity) || 1));
  if (product.stock !== null && product.stock !== undefined && nextQuantity > Number(product.stock)) return showToast(`Disponível: ${Number(product.stock)} unidade(s).`);
  cart[product.id] = nextQuantity;
  resetShipping(); saveCart(); renderCart();
  showToast("Adicionado à sua sacola ✦");
}
function cartLines() {
  return Object.entries(cart).map(([id, quantity]) => ({ product: products.find(item => item.id === id), quantity: Number(quantity) })).filter(line => line.product && line.quantity > 0);
}
function cartSubtotal() {
  return cartLines().reduce((sum, line) => sum + line.product.price * line.quantity, 0);
}
function cartQuantity() {
  return cartLines().reduce((sum, line) => sum + line.quantity, 0);
}
function resetShipping() {
  quotedPostalCode = "";
  shippingQuote = null;
  selectedShipping = null;
  document.querySelector("#shippingResults").innerHTML = "";
  document.querySelector("#cartShippingResults").innerHTML = "";
  document.querySelector("#shippingTotalRow").hidden = true;
}
function renderCart() {
  if (!storeDataLoaded) {
    const savedQuantity = Object.values(cart).reduce((sum, quantity) => sum + Math.max(0, Number(quantity) || 0), 0);
    document.querySelector("#cartCount").textContent = savedQuantity;
    document.querySelector("#drawerCount").textContent = `(${savedQuantity})`;
    document.querySelector("#cartItems").innerHTML = '<p class="store-data-state" role="status">Carregando sua sacola e conferindo o estoque…</p>';
    document.querySelector("#cartItems").hidden = false;
    document.querySelector("#cartEmpty").hidden = true;
    document.querySelector("#drawerFooter").hidden = true;
    document.querySelector("#cartShippingFormWrap").hidden = true;
    return;
  }
  if (storeDataFailed && Object.keys(cart).length) {
    document.querySelector("#cartItems").innerHTML = '<p class="store-data-state" role="alert">Não foi possível confirmar seus itens com o estoque atual. Atualize a página para continuar.</p>';
    document.querySelector("#cartItems").hidden = false;
    document.querySelector("#cartEmpty").hidden = true;
    document.querySelector("#drawerFooter").hidden = true;
    document.querySelector("#cartShippingFormWrap").hidden = true;
    return;
  }
  const lines = cartLines();
  const quantity = cartQuantity();
  document.querySelector("#cartCount").textContent = quantity;
  document.querySelector("#drawerCount").textContent = `(${quantity})`;
  document.querySelector("#cartItems").innerHTML = lines.map(({ product, quantity: count }) => `<div class="cart-line"><div class="cart-thumb" style="--art-a:${safeText(product.art?.[0] || "#b4a7f3")};--art-b:${safeText(product.art?.[1] || "#6b5bbb")}" aria-hidden="true">${product.imageUrl ? `<img src="${safeText(product.imageUrl)}" alt="" />` : safeText(product.mark)}</div><div class="cart-line-info"><strong>${safeText(product.name)}</strong><small>${formatPrice(product.price)} cada</small><div class="quantity-control"><button type="button" data-quantity="${safeText(product.id)}" data-delta="-1" aria-label="Diminuir quantidade">−</button><span>${count}</span><button type="button" data-quantity="${safeText(product.id)}" data-delta="1" aria-label="Aumentar quantidade" ${product.stock !== null && count >= product.stock ? "disabled" : ""}>+</button></div></div><span class="line-price">${formatPrice(product.price * count)}</span></div>`).join("");
  document.querySelector("#cartEmpty").hidden = quantity > 0;
  document.querySelector("#cartItems").hidden = quantity === 0;
  document.querySelector("#drawerFooter").hidden = quantity === 0;
  document.querySelector("#cartShippingFormWrap").hidden = quantity === 0;
  const cartZipInput = document.querySelector("#cartDestinationZip");
  if (!cartZipInput.value) cartZipInput.value = quotedPostalCode || customerProfile.postal_code || document.querySelector("#destinationZip").value || "";
  document.querySelector("#cartSubtotal").textContent = formatPrice(cartSubtotal());
  const total = cartSubtotal() + (selectedShipping?.price || 0);
  document.querySelector("#cartTotal").textContent = formatPrice(total);
  document.querySelector("#shippingTotalRow").hidden = !selectedShipping;
  if (selectedShipping) document.querySelector("#shippingCost").textContent = formatPrice(selectedShipping.price);
  document.querySelector("#shippingMessage").textContent = selectedShipping
    ? `${selectedShipping.name} · ${selectedShipping.days ? `${selectedShipping.days} dia(s) úteis` : "prazo da transportadora"}`
    : "Informe seu CEP abaixo para consultar o frete.";
  renderCheckoutSummary();
}
function renderCheckoutSummary() {
  const itemsHolder = document.querySelector("#checkoutOrderItems");
  if (!itemsHolder) return;
  itemsHolder.innerHTML = cartLines().map(({ product, quantity }) => `<div class="checkout-order-line"><span>${quantity}× ${safeText(product.name)}</span><strong>${formatPrice(product.price * quantity)}</strong></div>`).join("");
  document.querySelector("#checkoutSubtotal").textContent = formatPrice(cartSubtotal());
  document.querySelector("#checkoutShippingCost").textContent = selectedShipping ? formatPrice(selectedShipping.price) : "A calcular";
  document.querySelector("#checkoutTotal").textContent = formatPrice(cartSubtotal() + (selectedShipping?.price || 0));
}
function fillCheckoutForm() {
  const emailField = document.querySelector("#checkoutEmail");
  if (!emailField) return;
  emailField.value = currentUser?.email || "";
  emailField.readOnly = Boolean(currentUser);
  document.querySelector("#checkoutAccountPrompt").hidden = Boolean(currentUser);
  const values = {
    full_name: customerProfile.full_name || currentUser?.user_metadata?.full_name || "",
    phone: customerProfile.phone || currentUser?.user_metadata?.phone || "",
    postal_code: quotedPostalCode || document.querySelector("#cartDestinationZip").value || customerProfile.postal_code || "",
    street: customerProfile.street || "",
    address_number: customerProfile.address_number || "",
    city: customerProfile.city || "",
    state: customerProfile.state || ""
  };
  for (const [key, value] of Object.entries(values)) {
    const field = document.querySelector(`#checkoutAddressForm [name="${key}"]`);
    if (field && (!field.value || currentUser)) field.value = value;
  }
}
function openCart() {
  document.querySelector("#cartBackdrop").hidden = false;
  const drawer = document.querySelector("#cartDrawer");
  drawer.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => drawer.classList.add("is-open"));
  document.body.style.overflow = "hidden";
  document.querySelector("#closeCart").focus();
}
function closeCart() {
  const drawer = document.querySelector("#cartDrawer");
  drawer.classList.remove("is-open");
  drawer.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  setTimeout(() => { document.querySelector("#cartBackdrop").hidden = true; }, 280);
  document.querySelector("#openCart").focus();
}
function setFilter(filter) {
  activeFilter = filter;
  activeCollectionId = "";
  activeProductCategory = "";
  activeLanguage = "";
  currentPage = 1;
  document.querySelectorAll("[data-language-filter]").forEach(button => {
    const active = button.dataset.languageFilter === "";
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelector("#collectionFilterSelect").value = "";
  renderCollectionFilters();
  filterButtons.forEach(button => {
    const isActive = button.dataset.filter === filter;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  renderProducts();
}

async function initializeAuth() {
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    if (config.authReady) {
      const { createClient } = await import(supabaseSdkUrl);
      supabase = createClient(config.supabaseUrl, config.supabaseKey);
      const result = await supabase.auth.getSession();
      session = result.data.session;
      currentUser = session?.user || null;
      supabase.auth.onAuthStateChange((_event, nextSession) => {
        session = nextSession;
        currentUser = nextSession?.user || null;
        updateAccountButtons();
        if (currentUser && location.hash.startsWith("#checkout")) window.setTimeout(loadCustomerProfile, 0);
        if (!currentUser && location.hash.startsWith("#minha-conta")) {
          window.setTimeout(() => {
            history.replaceState({}, "", "/#inicio");
            setPageVisibility();
          }, 0);
        }
      });
    }
  } catch { /* As telas seguem abertas e mostram que falta configurar o servidor. */ }
  updateAccountButtons();
}
function updateAccountButtons() {
  const name = currentUser?.user_metadata?.full_name?.trim();
  document.querySelector("#openAccount").textContent = currentUser ? (name || "Minha conta") : "Entrar";
  document.querySelector("#createAccount").hidden = Boolean(currentUser);
}
function setAccountMessage(message, isError = false) {
  accountMessage.textContent = message;
  accountMessage.classList.toggle("is-error", isError);
}
function setCustomerProfileMessage(message, isError = false) {
  const target = document.querySelector("#customerProfileMessage");
  target.textContent = message;
  target.classList.toggle("is-error", isError);
}
function openAccount(mode = "signin") {
  if (currentUser) return showCustomerPage("overview");
  accountDialog.showModal();
  setAccountMessage("");
  showAuth(mode);
}
function showAuth(mode) {
  document.querySelector("#authPanel").hidden = false;
  const isSignup = mode === "signup";
  document.querySelector("#resendConfirmation").hidden = true;
  document.querySelector("#signInForm").hidden = isSignup;
  document.querySelector("#signUpForm").hidden = !isSignup;
  document.querySelector("#accountTitle").textContent = isSignup ? "Crie sua conta" : "Acesse sua conta";
  document.querySelector("#accountIntro").textContent = isSignup
    ? "Para acompanhar seus pedidos e guardar seus endereços."
    : "Entre para guardar seus dados e acompanhar seus pedidos.";
  document.querySelector("#switchAccountMode").innerHTML = isSignup ? 'Já tem conta? <strong>Entrar</strong>' : 'Ainda não tem conta? <strong>Criar conta</strong>';
  if (!supabase) setAccountMessage("A conexão de contas ainda precisa ser configurada no servidor.", true);
}
function customerInitials(name) {
  return String(name || "Akari").trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toLocaleUpperCase("pt-BR")).join("") || "AK";
}
function customerName() {
  return customerProfile.full_name?.trim() || currentUser?.user_metadata?.full_name?.trim() || currentUser?.email?.split("@")[0] || "Colecionador";
}
function renderCompanion() {
  const companion = companionOptions[selectedCompanion] || companionOptions.litwick;
  document.querySelector("#customerCompanionHero").src = companion.image;
  document.querySelector("#customerCompanionHero").alt = companion.alt;
  document.querySelector("#customerCompanionMini").src = companion.image;
  document.querySelector("#customerCompanionName").textContent = companion.name;
  document.querySelectorAll("[data-companion]").forEach(button => {
    const isSelected = button.dataset.companion === selectedCompanion;
    button.classList.toggle("is-selected", isSelected);
    button.setAttribute("aria-pressed", String(isSelected));
  });
}
function renderCustomerSummary() {
  const name = customerName();
  const email = currentUser?.email || "";
  const hasAddress = Boolean(customerProfile.postal_code && customerProfile.street && customerProfile.address_number && customerProfile.city && customerProfile.state);
  const checks = [
    { label: "Nome completo", complete: Boolean(customerProfile.full_name?.trim()) },
    { label: "WhatsApp para contato", complete: Boolean(customerProfile.phone?.trim()) },
    { label: "Endereço de entrega", complete: hasAddress }
  ];
  const completed = checks.filter(item => item.complete).length;
  document.querySelector("#customerName").textContent = name;
  document.querySelector("#customerInitials").textContent = customerInitials(name);
  document.querySelector("#profileAvatarInitials").textContent = customerInitials(name);
  document.querySelector("#customerEmailAddress").textContent = email;
  document.querySelector("#customerWelcome").textContent = `✦ Boas-vindas à sua coleção, ${name.split(/\s+/)[0]}.`;
  document.querySelector("#customerEmailStatus").textContent = currentUser?.email_confirmed_at || currentUser?.confirmed_at ? "E-mail confirmado" : "Conta ativa";
  document.querySelector("#profileProgressFill").style.width = `${Math.round(completed / checks.length * 100)}%`;
  document.querySelector("#profileProgressText").textContent = `${completed} de ${checks.length} informações preenchidas`;
  document.querySelector("#profileStepCount").textContent = `${completed} de ${checks.length}`;
  document.querySelector("#profileChecklist").innerHTML = checks.map(item => `<li class="${item.complete ? "is-complete" : ""}"><span aria-hidden="true">${item.complete ? "✓" : "○"}</span>${safeText(item.label)}<small>${item.complete ? "Salvo" : "Adicionar"}</small></li>`).join("");
  document.querySelector("#customerProfileEmail").value = email;
  renderCompanion();
}
function renderCustomerView() {
  document.querySelectorAll("[data-customer-panel]").forEach(panel => { panel.hidden = panel.dataset.customerPanel !== customerView; });
  document.querySelectorAll("[data-customer-view]").forEach(button => {
    if (button.dataset.customerView === customerView) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  document.querySelectorAll("[data-profile-tab]").forEach(button => {
    const selected = button.dataset.profileTab === profileTab;
    button.setAttribute("aria-selected", String(selected));
    button.classList.toggle("is-active", selected);
  });
  document.querySelectorAll("[data-profile-panel]").forEach(panel => { panel.hidden = panel.dataset.profilePanel !== profileTab; });
}
function showCustomerPage(view = "overview", pushHistory = true) {
  if (!currentUser) { openAccount("signin"); return; }
  customerView = view;
  if (!location.hash.startsWith("#minha-conta")) {
    if (pushHistory) history.pushState({}, "", "/#minha-conta");
    else history.replaceState({}, "", "/#minha-conta");
  }
  setPageVisibility();
  renderCustomerView();
  loadCustomerProfile();
  loadOrders();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
async function loadCustomerProfile() {
  if (!currentUser) return;
  const form = document.querySelector("#customerProfileForm");
  customerProfile = {
    full_name: currentUser.user_metadata?.full_name || "",
    phone: currentUser.user_metadata?.phone || "",
    postal_code: "", street: "", address_number: "", city: "", state: ""
  };
  if (supabase) {
    const { data } = await supabase.from("profiles").select("full_name,phone,postal_code,street,address_number,city,state").eq("id", currentUser.id).maybeSingle();
    if (data) customerProfile = { ...customerProfile, ...data };
  }
  for (const [key, value] of Object.entries(customerProfile)) {
    const field = form.querySelector(`[name="${key}"]`);
    if (field) field.value = value || "";
  }
  if (!quotedPostalCode && !document.querySelector("#cartDestinationZip").value) document.querySelector("#cartDestinationZip").value = customerProfile.postal_code || "";
  if (!quotedPostalCode && !document.querySelector("#destinationZip").value) document.querySelector("#destinationZip").value = customerProfile.postal_code || "";
  fillCheckoutForm();
  selectedCompanion = companionOptions[currentUser.user_metadata?.companion] ? currentUser.user_metadata.companion : "litwick";
  renderCustomerSummary();
}
async function loadOrders() {
  const fullList = document.querySelector("#customerOrderList");
  const recentList = document.querySelector("#recentOrderList");
  if (!session?.access_token) { fullList.innerHTML = recentList.innerHTML = "<p>Entre para ver seus pedidos.</p>"; return; }
  fullList.innerHTML = recentList.innerHTML = "<p>Carregando pedidos…</p>";
  try {
    const response = await fetch("/api/orders", { headers: { Authorization: `Bearer ${session.access_token}` } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui carregar os pedidos.");
    const orders = Array.isArray(result.orders) ? result.orders : [];
    document.querySelector("#orderCount").textContent = `${orders.length} ${orders.length === 1 ? "pedido" : "pedidos"}`;
    if (!orders.length) { fullList.innerHTML = recentList.innerHTML = '<div class="customer-empty-state"><span aria-hidden="true">✧</span><strong>Nenhum pedido por aqui ainda</strong><p>Quando você fechar um pedido com esta conta, ele aparecerá nesta lista.</p><a href="/#inicio">Explorar a loja →</a></div>'; return; }
    const statusNames = { pending: "Aguardando pagamento", paid: "Pago", processing: "Em preparação", shipped: "Enviado", delivered: "Entregue", cancelled: "Cancelado", refunded: "Reembolsado" };
    const cards = orders.map(order => {
      const orderId = String(order.id || "").slice(0, 8).toUpperCase();
      const date = order.created_at ? new Date(order.created_at).toLocaleDateString("pt-BR") : "Data não disponível";
      const status = statusNames[order.status] || String(order.status || "Em andamento");
      const itemSummary = Array.isArray(order.order_items) ? order.order_items.map(item => `${Number(item.quantity) || 1}× ${safeText(item.title || "Item")}`).join(" · ") : "";
      return `<article class="order-card customer-order-card"><div class="customer-order-main"><div><strong>Pedido ${safeText(orderId)}</strong><small>${safeText(date)} · <span class="order-status">${safeText(status)}</span></small></div>${itemSummary ? `<p>${itemSummary}</p>` : ""}</div><b>${formatPrice(order.total)}</b></article>`;
    });
    fullList.innerHTML = cards.join("");
    recentList.innerHTML = cards.slice(0, 1).join("");
  } catch (error) { fullList.innerHTML = recentList.innerHTML = `<p>${safeText(error.message)}</p>`; }
}
function cleanZip(value) { return String(value || "").replace(/\D/g, "").slice(0, 8); }
function renderShippingOptions(result, holder, radioName) {
  const options = result.options || [];
  if (!options.length) { holder.innerHTML = "<p class=shipping-error>Nenhuma opção de entrega disponível.</p>"; return; }
  holder.innerHTML = `<p class="shipping-result-title">${options.length} opções de entrega</p>${options.map(option => `<label class="shipping-option"><input type="radio" name="${radioName}" value="${safeText(option.serviceId)}" data-price="${Number(option.price)}" data-name="${safeText(`${option.company} · ${option.serviceName}`)}" data-days="${Number(option.deliveryDays)}" /><span><strong>${safeText(option.company)} · ${safeText(option.serviceName)}</strong><small>${option.deliveryDays ? `${option.deliveryDays} dia(s) úteis` : "Prazo informado pela transportadora"}</small></span><b>${formatPrice(option.price)}</b></label>`).join("")}`;
}
function showShippingOptions(result) {
  renderShippingOptions(result, document.querySelector("#shippingResults"), "shippingOptionCheckout");
  renderShippingOptions(result, document.querySelector("#cartShippingResults"), "shippingOptionCart");
}
async function calculateShipping(postalCode, button, resultHolder) {
  if (!cartQuantity()) return showToast("Coloque produtos na sacola primeiro.");
  postalCode = cleanZip(postalCode);
  if (postalCode.length !== 8) { resultHolder.innerHTML = "<p class=shipping-error>Digite um CEP válido com 8 números.</p>"; return; }
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Consultando…";
  document.querySelector("#shippingResults").innerHTML = "<p>Consultando opções de entrega…</p>";
  document.querySelector("#cartShippingResults").innerHTML = "<p>Consultando opções de entrega…</p>";
  quotedPostalCode = "";
  selectedShipping = null;
  shippingQuote = null;
  renderCart();
  try {
    const response = await fetch("/api/shipping/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postalCode, items: cartLines().map(line => ({ id: line.product.id, quantity: line.quantity })) }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui consultar o frete.");
    shippingQuote = result;
    quotedPostalCode = postalCode;
    document.querySelector("#cartDestinationZip").value = postalCode;
    document.querySelector("#destinationZip").value = postalCode;
    showShippingOptions(result);
  } catch (error) {
    const message = `<p class="shipping-error">${safeText(error.message)}</p>`;
    document.querySelector("#shippingResults").innerHTML = message;
    document.querySelector("#cartShippingResults").innerHTML = message;
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

document.querySelector("#currentYear").textContent = new Date().getFullYear();
setPageVisibility();
renderProducts();
renderCart();
renderProductDetail();
const authReady = initializeAuth();
authReady.then(() => {
  if (location.hash.startsWith("#checkout")) {
    fillCheckoutForm();
    if (currentUser) loadCustomerProfile();
  }
});
refreshStoreData();

filterButtons.forEach(button => button.addEventListener("click", () => setFilter(button.dataset.filter)));
searchInput.addEventListener("input", () => { document.querySelector("#catalogSearchInput").value = searchInput.value; currentPage = 1; renderProducts(); });
searchInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !catalogPage) {
    event.preventDefault();
    const query = searchInput.value.trim();
    location.assign(`/catalogo${query ? `?q=${encodeURIComponent(query)}` : ""}`);
  }
});
document.querySelector("#catalogSearchInput").addEventListener("input", event => { searchInput.value = event.currentTarget.value; currentPage = 1; renderProducts(); });
document.querySelector("#collectionFilterSelect").addEventListener("change", event => setCollection(event.currentTarget.value));
document.querySelector("#categoryTabs").addEventListener("click", event => {
  const button = event.target.closest("[data-product-category]");
  if (!button) return;
  activeProductCategory = normalizeSlug(button.dataset.productCategory);
  currentPage = 1;
  renderProducts();
});
document.querySelector("#collectionLanguageFilters").addEventListener("click", event => {
  const button = event.target.closest("[data-collection-language]");
  if (!button) return;
  collectionLanguageFilter = button.dataset.collectionLanguage;
  renderCollectionsPage();
});
document.querySelector("#onlyCollectionsAvailable").addEventListener("change", event => {
  onlyCollectionsAvailable = event.currentTarget.checked;
  renderCollectionsPage();
});
const productsMenu = document.querySelector("#headerProductsMenu");
const productsMenuButton = document.querySelector("#productsMenuButton");
function setProductsMenuOpen(open) {
  productsMenu.classList.toggle("is-open", open);
  productsMenuButton.setAttribute("aria-expanded", String(open));
}
const productsMenuCanHover = window.matchMedia("(hover: hover) and (pointer: fine)");
productsMenu.addEventListener("pointerenter", event => {
  if (productsMenuCanHover.matches && event.pointerType !== "touch") setProductsMenuOpen(true);
});
productsMenu.addEventListener("pointerleave", event => {
  if (productsMenuCanHover.matches && event.pointerType !== "touch") setProductsMenuOpen(false);
});
productsMenuButton.addEventListener("click", () => {
  const open = productsMenuCanHover.matches || !productsMenu.classList.contains("is-open");
  setProductsMenuOpen(open);
});
document.addEventListener("click", event => {
  if (!productsMenu.contains(event.target)) setProductsMenuOpen(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") setProductsMenuOpen(false);
});
document.querySelector("#languageFilters").addEventListener("click", event => {
  const button = event.target.closest("[data-language-filter]");
  if (!button) return;
  activeLanguage = button.dataset.languageFilter;
  currentPage = 1;
  document.querySelectorAll("[data-language-filter]").forEach(option => {
    const active = option === button;
    option.classList.toggle("is-active", active);
    option.setAttribute("aria-pressed", String(active));
  });
  renderProducts();
});
document.querySelector("#availabilityFilters").addEventListener("click", event => {
  const button = event.target.closest("[data-availability]");
  if (!button) return;
  onlyAvailable = button.dataset.availability === "available";
  currentPage = 1;
  document.querySelectorAll("[data-availability]").forEach(option => {
    const active = option === button;
    option.classList.toggle("is-active", active);
    option.setAttribute("aria-pressed", String(active));
  });
  renderProducts();
});
document.querySelector("#applyCatalogFilters").addEventListener("click", () => {
  const minimum = Number(document.querySelector("#priceMin").value);
  const maximum = Number(document.querySelector("#priceMax").value);
  priceFloor = document.querySelector("#priceMin").value === "" ? null : minimum;
  priceCeiling = document.querySelector("#priceMax").value === "" ? null : maximum;
  currentPage = 1;
  renderProducts();
});
function handleAddProductClick(event) {
  const button = event.target.closest("[data-add]");
  if (!button) return;
  const product = products.find(item => item.id === button.dataset.add);
  addToCart(product, 1);
}
grid.addEventListener("click", handleAddProductClick);
document.querySelector("#vitrines").addEventListener("click", handleAddProductClick);
document.querySelectorAll("[data-nav-section]").forEach(link => link.addEventListener("click", () => {
  const section = link.dataset.navSection;
  if (["todos", "produtos", "avulsas", "protecao", "novidades"].includes(section)) setFilter(section === "novidades" ? "todos" : section);
}));
document.querySelectorAll("[data-showcase-next]").forEach(button => button.addEventListener("click", () => {
  const track = document.getElementById(button.dataset.showcaseNext);
  if (track) track.scrollBy({ left: track.clientWidth * 0.82, behavior: "smooth" });
}));
document.querySelectorAll("[data-home-filter]").forEach(link => link.addEventListener("click", () => setFilter(link.dataset.homeFilter)));
document.querySelector("#detailAdd").addEventListener("click", () => addToCart(currentDetailProduct, document.querySelector("#detailQuantity").value));
document.querySelector("#cartItems").addEventListener("click", event => {
  const button = event.target.closest("[data-quantity]");
  if (!button) return;
  const id = button.dataset.quantity;
  const product = products.find(item => item.id === id);
  if (Number(button.dataset.delta) > 0 && product?.stock !== null && Number(cart[id] || 0) >= Number(product.stock)) return showToast("Você chegou à quantidade disponível.");
  cart[id] = (cart[id] || 0) + Number(button.dataset.delta);
  if (cart[id] <= 0) delete cart[id];
  resetShipping(); saveCart(); renderCart();
});
document.querySelector("#shippingForm").addEventListener("submit", async event => {
  event.preventDefault();
  await calculateShipping(document.querySelector("#destinationZip").value, document.querySelector("#quoteButton"), document.querySelector("#shippingResults"));
});
document.querySelector("#cartShippingForm").addEventListener("submit", async event => {
  event.preventDefault();
  await calculateShipping(document.querySelector("#cartDestinationZip").value, document.querySelector("#cartQuoteButton"), document.querySelector("#cartShippingResults"));
});
function selectShippingOption(event) {
  const input = event.target.closest('input[name="shippingOptionCheckout"], input[name="shippingOptionCart"]');
  if (!input || !shippingQuote) return;
  selectedShipping = { quoteId: shippingQuote.quoteId, serviceId: input.value, price: Number(input.dataset.price), name: input.dataset.name, days: Number(input.dataset.days) };
  document.querySelectorAll('input[name="shippingOptionCheckout"], input[name="shippingOptionCart"]').forEach(option => { option.checked = option.value === input.value; });
  renderCart();
}
document.querySelector("#shippingResults").addEventListener("change", selectShippingOption);
document.querySelector("#cartShippingResults").addEventListener("change", selectShippingOption);
document.querySelector("#destinationZip").addEventListener("input", () => {
  const value = document.querySelector("#destinationZip").value;
  document.querySelector("#cartDestinationZip").value = value;
  if (shippingQuote && cleanZip(value) !== quotedPostalCode) { resetShipping(); renderCart(); }
});
document.querySelector("#cartDestinationZip").addEventListener("input", () => {
  const value = document.querySelector("#cartDestinationZip").value;
  document.querySelector("#destinationZip").value = value;
  if (shippingQuote && cleanZip(value) !== quotedPostalCode) { resetShipping(); renderCart(); }
});
document.querySelector("#openCart").addEventListener("click", openCart);
document.querySelector("#closeCart").addEventListener("click", closeCart);
document.querySelector("#cartBackdrop").addEventListener("click", closeCart);
document.querySelector("#continueShopping").addEventListener("click", closeCart);
document.querySelector("#checkoutBackToCart").addEventListener("click", openCart);
document.querySelector("#checkoutSignUp").addEventListener("click", () => openAccount("signup"));
document.querySelector("#checkoutSignIn").addEventListener("click", () => openAccount("signin"));
document.querySelector("#sortSelect").addEventListener("change", event => {
  sortMode = event.currentTarget.value;
  currentPage = 1;
  renderProducts();
});
document.querySelector("#catalogPagination").addEventListener("click", event => {
  const button = event.target.closest("[data-page]");
  if (!button) return;
  currentPage = Number(button.dataset.page) || 1;
  renderProducts();
  document.querySelector("#catalogo").scrollIntoView({ behavior: "smooth", block: "start" });
});
document.querySelector("#clearFilters").addEventListener("click", () => {
  searchInput.value = "";
  document.querySelector("#catalogSearchInput").value = "";
  document.querySelector("#priceMin").value = "";
  document.querySelector("#priceMax").value = "";
  onlyAvailable = false;
  activeLanguage = "";
  setFilter("todos");
  document.querySelector('[data-availability="all"]').click();
});
document.querySelectorAll("[data-nav-filter], [data-banner-filter]").forEach(link => link.addEventListener("click", () => setFilter(link.dataset.navFilter || link.dataset.bannerFilter)));

document.querySelector("#openAccount").addEventListener("click", () => openAccount());
document.querySelector("#createAccount").addEventListener("click", () => openAccount("signup"));
document.querySelectorAll("[data-footer-account]").forEach(button => button.addEventListener("click", () => openAccount()));
document.querySelectorAll("[data-footer-cart]").forEach(button => button.addEventListener("click", () => openCart()));
document.querySelector("#closeAccount").addEventListener("click", () => accountDialog.close());
document.querySelector("#switchAccountMode").addEventListener("click", () => showAuth(document.querySelector("#signInForm").hidden ? "signin" : "signup"));
accountDialog.addEventListener("click", event => { if (event.target === accountDialog) accountDialog.close(); });
document.querySelectorAll("[data-customer-view]").forEach(button => button.addEventListener("click", () => showCustomerPage(button.dataset.customerView)));
document.querySelectorAll("[data-open-customer-view]").forEach(button => button.addEventListener("click", () => {
  if (button.dataset.openProfileTab) profileTab = button.dataset.openProfileTab;
  showCustomerPage(button.dataset.openCustomerView);
}));
document.querySelectorAll("[data-profile-tab]").forEach(button => button.addEventListener("click", () => {
  profileTab = button.dataset.profileTab;
  setCustomerProfileMessage("");
  renderCustomerView();
}));
document.querySelector("#signInForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!supabase) return showAuth("signin");
  const form = new FormData(event.currentTarget);
  const { error } = await supabase.auth.signInWithPassword({ email: form.get("email"), password: form.get("password") });
  if (error) setAccountMessage(error.message, true);
  else { accountDialog.close(); showCustomerPage("overview"); }
});
document.querySelector("#signUpForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!supabase) return showAuth("signup");
  const form = new FormData(event.currentTarget);
  const fullName = String(form.get("full_name") || "").trim().replace(/\s+/g, " ");
  const password = String(form.get("password") || "");
  const confirmPassword = String(form.get("confirm_password") || "");
  if (password !== confirmPassword) return setAccountMessage("As senhas não são iguais. Confira os dois campos.", true);
  const { data, error } = await supabase.auth.signUp({
    email: String(form.get("email") || "").trim(),
    password,
    options: {
      data: { full_name: fullName, phone: String(form.get("phone") || "").trim() },
      emailRedirectTo: `${window.location.origin}/`
    }
  });
  const resendButton = document.querySelector("#resendConfirmation");
  resendButton.hidden = false;
  if (error) {
    const message = error.message === "Database error saving new user"
      ? "O Supabase não conseguiu salvar a conta. O banco precisa ser corrigido antes da confirmação por e-mail."
      : error.message;
    setAccountMessage(message, true);
  } else if (data.session) {
    resendButton.hidden = true;
    accountDialog.close();
    showCustomerPage("overview");
  } else setAccountMessage("Confira seu e-mail para confirmar o cadastro. Se não chegar, use o botão de reenvio.");
});
document.querySelector("#resendConfirmation").addEventListener("click", async event => {
  const button = event.currentTarget;
  const email = String(new FormData(document.querySelector("#signUpForm")).get("email") || "").trim();
  if (!supabase) return setAccountMessage("A conexão de contas ainda não está disponível.", true);
  if (!email) return setAccountMessage("Digite seu e-mail no formulário acima e tente novamente.", true);
  button.disabled = true;
  try {
    const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: `${window.location.origin}/` } });
    if (error) setAccountMessage(error.message, true);
    else setAccountMessage("Se houver um cadastro pendente para esse e-mail, enviaremos uma nova confirmação.");
  } catch (error) {
    setAccountMessage(error.message || "Não consegui reenviar agora. Tente novamente mais tarde.", true);
  } finally { button.disabled = false; }
});
document.querySelectorAll("[data-password-toggle]").forEach(button => button.addEventListener("click", () => {
  const input = document.getElementById(button.dataset.passwordToggle);
  const reveal = input.type === "password";
  input.type = reveal ? "text" : "password";
  button.textContent = reveal ? "ocultar" : "mostrar";
  button.setAttribute("aria-pressed", String(reveal));
}));
document.querySelector("#customerProfileForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!supabase || !currentUser) return setCustomerProfileMessage("Entre na sua conta novamente para salvar os dados.", true);
  const form = new FormData(event.currentTarget);
  const values = Object.fromEntries(["full_name", "phone", "postal_code", "street", "address_number", "city", "state"].map(key => [key, String(form.get(key) || "").trim()]));
  setCustomerProfileMessage("Salvando seus dados…");
  const { error } = await supabase.from("profiles").update(values).eq("id", currentUser.id);
  if (error) return setCustomerProfileMessage(error.message, true);
  const { data: userData, error: userError } = await supabase.auth.updateUser({ data: { full_name: values.full_name, phone: values.phone } });
  if (userError) return setCustomerProfileMessage(`Os dados foram salvos, mas não consegui atualizar o nome da conta: ${userError.message}`, true);
  currentUser = userData.user || currentUser;
  customerProfile = { ...customerProfile, ...values };
  updateAccountButtons();
  renderCustomerSummary();
  document.querySelector("#destinationZip").value = values.postal_code;
  setCustomerProfileMessage("Alterações salvas no seu perfil.");
});
document.querySelectorAll("[data-companion]").forEach(button => button.addEventListener("click", async () => {
  const nextCompanion = button.dataset.companion;
  if (!companionOptions[nextCompanion] || nextCompanion === selectedCompanion) return;
  const previousCompanion = selectedCompanion;
  selectedCompanion = nextCompanion;
  renderCompanion();
  setCustomerProfileMessage("Salvando seu companheiro…");
  const { data, error } = await supabase.auth.updateUser({ data: { companion: nextCompanion } });
  if (error) {
    selectedCompanion = previousCompanion;
    renderCompanion();
    setCustomerProfileMessage(error.message, true);
  } else {
    currentUser = data.user || currentUser;
    setCustomerProfileMessage(`${companionOptions[nextCompanion].name} escolhido para acompanhar sua coleção.`);
  }
}));
document.querySelector("#signOutCustomer").addEventListener("click", async () => {
  if (supabase) await supabase.auth.signOut();
  accountDialog.close();
  history.replaceState({}, "", "/#inicio");
  setPageVisibility();
});
window.addEventListener("hashchange", () => {
  setPageVisibility();
  if (location.hash.startsWith("#minha-conta") && currentUser) { renderCustomerView(); loadCustomerProfile(); loadOrders(); }
});
window.addEventListener("popstate", () => {
  setPageVisibility();
  if (location.hash.startsWith("#minha-conta") && currentUser) { renderCustomerView(); loadCustomerProfile(); loadOrders(); }
});
document.querySelector("#confirmationCta").addEventListener("click", () => {
  if (currentUser) showCustomerPage("overview");
  else openAccount("signin");
});
document.querySelector("#checkoutButton").addEventListener("click", async () => {
  if (!cartQuantity()) return;
  closeCart();
  history.pushState({}, "", "/#checkout");
  setPageVisibility();
  if (currentUser) await loadCustomerProfile();
  fillCheckoutForm();
  renderCheckoutSummary();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
document.querySelector("#payButton").addEventListener("click", async () => {
  if (!cartQuantity()) return showToast("Coloque produtos na sacola primeiro.");
  if (!currentUser || !session) { openAccount("signin"); setAccountMessage("Entre ou crie sua conta para continuar com o pedido."); return; }
  if (!selectedShipping) return showToast("Calcule e escolha uma opção de entrega.");
  const form = document.querySelector("#checkoutAddressForm");
  if (!form.reportValidity()) return;
  const values = Object.fromEntries(["full_name", "phone", "postal_code", "street", "address_number", "city", "state"].map(key => [key, String(new FormData(form).get(key) || "").trim()]));
  values.postal_code = cleanZip(values.postal_code);
  values.state = values.state.toUpperCase();
  const button = document.querySelector("#payButton");
  button.disabled = true; button.textContent = "Abrindo pagamento…";
  try {
    const { error: profileError } = await supabase.from("profiles").update(values).eq("id", currentUser.id);
    if (profileError) throw new Error(`Não consegui salvar seu endereço: ${profileError.message}`);
    customerProfile = { ...customerProfile, ...values };
    const response = await fetch("/api/checkout", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ items: cartLines().map(line => ({ id: line.product.id, quantity: line.quantity })), quoteId: selectedShipping.quoteId, serviceId: selectedShipping.serviceId }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui iniciar o pagamento.");
    window.location.assign(result.checkoutUrl);
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; button.innerHTML = 'Continuar para o pagamento <span aria-hidden="true">→</span>'; }
});

let slideElements = [...document.querySelectorAll(".promo-slide")];
let slideDots = [...document.querySelectorAll("#slideDots button")];
let activeSlide = 0;
let slidesPaused = false;
function showSlide(index) {
  if (!slideElements.length) return;
  activeSlide = (index + slideElements.length) % slideElements.length;
  slideElements.forEach((slide, i) => slide.classList.toggle("is-active", i === activeSlide));
  slideDots.forEach((dot, i) => dot.classList.toggle("is-active", i === activeSlide));
  document.querySelector(".promo-carousel").classList.toggle("mobile-image-active", slideElements[activeSlide]?.classList.contains("has-mobile-image") || false);
}
document.querySelector("#previousSlide").addEventListener("click", () => showSlide(activeSlide - 1));
document.querySelector("#nextSlide").addEventListener("click", () => showSlide(activeSlide + 1));
function bindSlideDots() { slideDots = [...document.querySelectorAll("#slideDots button")]; slideDots.forEach((dot, i) => { dot.onclick = () => showSlide(i); }); }
bindSlideDots();
function addManagedBanners(banners) {
  const track = document.querySelector("#promoTrack");
  const dots = document.querySelector("#slideDots");
  for (const banner of banners) {
    if (!banner.imageUrl || track.querySelector(`[data-managed-banner="${CSS.escape(String(banner.id))}"]`)) continue;
    const selectedCollection = collections.find(item => item.id === banner.collectionId) || collections.find(item => item.slug === banner.collectionSlug);
    const collectionId = selectedCollection?.id || banner.collectionId || "";
    const collectionSlug = selectedCollection?.slug || banner.collectionSlug || "";
    const slide = document.createElement("article");
    slide.className = "promo-slide promo-image-slide";
    slide.dataset.managedBanner = String(banner.id);
    if (banner.mobileImageUrl) slide.classList.add("has-mobile-image");
    const link = document.createElement("a");
    link.className = "promo-image-link";
    let destination = collectionId
      ? `/catalogo?colecao=${encodeURIComponent(collectionId)}`
      : collectionSlug
        ? `/catalogo?colecao=${encodeURIComponent(collectionSlug)}`
        : String(banner.linkUrl || "/catalogo");
    if (destination === "#catalogo") destination = "/catalogo";
    link.href = destination.startsWith("#") || (destination.startsWith("/") && !destination.startsWith("//")) || /^https?:\/\//i.test(destination) ? destination : "/catalogo";
    link.setAttribute("aria-label", `Ver destaque: ${banner.title || "Akari Cards"}`);
    const picture = document.createElement("picture");
    picture.className = "promo-image-picture";
    if (banner.mobileImageUrl) {
      const mobileSource = document.createElement("source");
      mobileSource.media = "(max-width: 640px)";
      mobileSource.srcset = banner.mobileImageUrl;
      picture.append(mobileSource);
    }
    const image = document.createElement("img");
    image.src = banner.imageUrl;
    image.alt = banner.altText || banner.title || "Banner da Akari Cards";
    image.loading = slideElements.length ? "lazy" : "eager";
    image.decoding = "async";
    if (!slideElements.length) image.fetchPriority = "high";
    picture.append(image); link.append(picture); slide.append(link); track.append(slide);
    const dot = document.createElement("button");
    dot.type = "button"; dot.setAttribute("aria-label", `Banner ${slideElements.length + 1}: ${banner.title || "destaque"}`);
    dots.append(dot);
    slideElements = [...document.querySelectorAll(".promo-slide")];
  }
  slideElements = [...document.querySelectorAll(".promo-slide")];
  bindSlideDots();
  document.querySelector(".promo-carousel").hidden = !homePage || slideElements.length === 0;
  document.querySelectorAll(".carousel-arrow, .carousel-controls").forEach(control => { control.hidden = slideElements.length <= 1; });
  if (slideElements.length) showSlide(Math.min(activeSlide, slideElements.length - 1));
}
document.querySelector("#toggleSlides").addEventListener("click", event => {
  slidesPaused = !slidesPaused;
  event.currentTarget.textContent = slidesPaused ? "▶" : "Ⅱ";
  event.currentTarget.setAttribute("aria-label", slidesPaused ? "Retomar banners" : "Pausar banners");
});
setInterval(() => { if (!slidesPaused && !document.hidden) showSlide(activeSlide + 1); }, 6000);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.querySelector("#cartDrawer").classList.contains("is-open")) closeCart();
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); if (catalogPage) searchInput.focus(); else location.assign("/catalogo"); }
});

function showEmailConfirmation(errorCode = "") {
  const failed = Boolean(errorCode);
  document.querySelector("#confirmationTitle").textContent = failed ? "Não foi possível confirmar" : "E-mail confirmado!";
  document.querySelector("#confirmationMessage").textContent = failed
    ? "✦ Este link de confirmação expirou ou já foi usado."
    : "✦ Pronto. Agora você pode fechar pedidos com a sua conta.";
  document.querySelector("#confirmationHint").textContent = failed
    ? "Volte para entrar na sua conta. Se o cadastro ainda estiver pendente, solicite um novo e-mail de confirmação."
    : "Sua conta está pronta para acompanhar seus pedidos e guardar seus dados.";
  document.querySelector("#confirmationCta").innerHTML = failed ? "Ir para entrar <span aria-hidden=\"true\">→</span>" : "Ir para a minha conta <span aria-hidden=\"true\">→</span>";
  history.replaceState({}, "", "/#email-confirmado");
  setPageVisibility();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

const params = new URLSearchParams(location.search);
if (params.get("integration") === "connected") showToast("Melhor Envio conectado à loja.");
if (params.has("integration")) history.replaceState({}, "", location.pathname);
if (params.has("pagamento")) authReady.then(() => confirmPaymentReturn(params));
authReady.then(() => {
  if (initialAuthError) showEmailConfirmation(initialAuthError);
  else if (["signup", "email"].includes(initialAuthCallbackType) || initialAuthCallbackCode) showEmailConfirmation();
  else if (location.hash.startsWith("#minha-conta")) {
    if (currentUser) showCustomerPage(customerView, false);
    else { history.replaceState({}, "", "/#inicio"); setPageVisibility(); openAccount("signin"); }
  }
});

async function confirmPaymentReturn(query) {
  const orderNsu = query.get("order_nsu");
  const transactionNsu = query.get("transaction_nsu");
  const slug = query.get("slug");
  if (!orderNsu || !transactionNsu || !slug || !session?.access_token) {
    showToast("Você voltou da InfinitePay. O pedido aparecerá após a confirmação.");
    history.replaceState({}, "", location.pathname);
    return;
  }
  try {
    const response = await fetch("/api/orders/confirm-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ order_nsu: orderNsu, transaction_nsu: transactionNsu, slug })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui confirmar o pagamento.");
    if (result.paid) {
      Object.keys(cart).forEach(id => delete cart[id]);
      saveCart(); renderCart();
      showToast("Pagamento confirmado pela InfinitePay. Pedido salvo na sua conta.");
    } else showToast("O pagamento ainda está sendo confirmado. Confira em Meus pedidos.");
  } catch (error) { showToast(error.message); }
  finally { history.replaceState({}, "", location.pathname); }
}
