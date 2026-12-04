import { products as starterProducts } from "./products.js";

const supabaseSdkUrl = "https://esm.sh/@supabase/supabase-js@2";
let supabase = null;
let session = null;
let currentUser = null;
let activeFilter = "todos";
let products = starterProducts.map(product => ({ ...product, stock: null, imageUrl: "", active: true }));
let sortByPrice = false;
let shippingQuote = null;
let selectedShipping = null;
let toastTimer;

const cart = loadCart();
const grid = document.querySelector("#productGrid");
const searchInput = document.querySelector("#searchInput");
const filterButtons = [...document.querySelectorAll(".filter-chip")];
const accountDialog = document.querySelector("#accountDialog");
const accountMessage = document.querySelector("#accountMessage");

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
function productCard(product) {
  const badge = product.tag ? `<span class="product-badge ${product.tagType ? `badge-${product.tagType}` : ""}">${safeText(product.tag)}</span>` : "";
  const noStock = product.stock !== null && Number(product.stock) <= 0;
  const stockLabel = product.stock === null || product.stock === undefined ? "" : noStock ? '<small class="stock-status is-empty">Esgotado</small>' : `<small class="stock-status">${Number(product.stock)} em estoque</small>`;
  const artClass = product.imageUrl ? "product-art has-photo" : "product-art";
  const image = product.imageUrl ? `<img class="product-photo" src="${safeText(product.imageUrl)}" alt="Foto de ${safeText(product.name)}" loading="lazy" />` : `<span class="art-glow"></span><div class="product-object"><span class="object-kind">AKARI CARDS</span><b class="object-mark">${safeText(product.mark)}</b><span class="object-name">${safeText(product.name.split(" · ")[0].toUpperCase())}</span><small class="object-kind">SÉRIE 01</small></div>`;
  return `<article class="product-card"><div class="${artClass}" style="--art-a:${safeText(product.art?.[0] || "#b4a7f3")};--art-b:${safeText(product.art?.[1] || "#6b5bbb")}">${badge}${image}</div><div class="product-info"><span class="product-category">${safeText(product.categoryLabel)}</span><h3 class="product-name">${safeText(product.name)}</h3><div class="product-bottom"><div class="product-price">${formatPrice(product.price)}<small>em até 3x no cartão</small>${stockLabel}</div><button class="add-button" type="button" data-add="${safeText(product.id)}" aria-label="Adicionar ${safeText(product.name)} à sacola" ${noStock ? "disabled" : ""}>${noStock ? "×" : "+"}</button></div></div></article>`;
}
function renderProducts() {
  const query = searchInput.value.trim().toLocaleLowerCase("pt-BR");
  let visible = products.filter(product => {
    const matchesCategory = activeFilter === "todos" || product.category === activeFilter;
    const matchesSearch = !query || `${product.name} ${product.categoryLabel}`.toLocaleLowerCase("pt-BR").includes(query);
    return matchesCategory && matchesSearch;
  });
  if (sortByPrice) visible = [...visible].sort((a, b) => a.price - b.price);
  grid.innerHTML = visible.map(productCard).join("");
  document.querySelector("#emptySearch").hidden = visible.length > 0;
  document.querySelector("#resultCount").textContent = `${visible.length} ${visible.length === 1 ? "produto" : "produtos"}`;
}
async function refreshStoreData() {
  try {
    const response = await fetch("/api/products");
    if (response.ok) {
      const result = await response.json();
      if (Array.isArray(result.products)) { products = result.products; renderProducts(); renderCart(); }
    }
  } catch { /* Os produtos de demonstração permanecem visíveis se o servidor estiver fora do ar. */ }
  try {
    const response = await fetch("/api/banners");
    if (response.ok) {
      const result = await response.json();
      if (Array.isArray(result.banners)) addManagedBanners(result.banners);
    }
  } catch { /* Os banners em destaque do HTML continuam disponíveis. */ }
}
function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 3200);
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
  shippingQuote = null;
  selectedShipping = null;
  document.querySelector("#shippingResults").innerHTML = "";
  document.querySelector("#shippingTotalRow").hidden = true;
}
function renderCart() {
  const lines = cartLines();
  const quantity = cartQuantity();
  document.querySelector("#cartCount").textContent = quantity;
  document.querySelector("#drawerCount").textContent = `(${quantity})`;
  document.querySelector("#cartItems").innerHTML = lines.map(({ product, quantity: count }) => `<div class="cart-line"><div class="cart-thumb" style="--art-a:${safeText(product.art?.[0] || "#b4a7f3")};--art-b:${safeText(product.art?.[1] || "#6b5bbb")}" aria-hidden="true">${product.imageUrl ? `<img src="${safeText(product.imageUrl)}" alt="" />` : safeText(product.mark)}</div><div class="cart-line-info"><strong>${safeText(product.name)}</strong><small>${formatPrice(product.price)} cada</small><div class="quantity-control"><button type="button" data-quantity="${safeText(product.id)}" data-delta="-1" aria-label="Diminuir quantidade">−</button><span>${count}</span><button type="button" data-quantity="${safeText(product.id)}" data-delta="1" aria-label="Aumentar quantidade" ${product.stock !== null && count >= product.stock ? "disabled" : ""}>+</button></div></div><span class="line-price">${formatPrice(product.price * count)}</span></div>`).join("");
  document.querySelector("#cartEmpty").hidden = quantity > 0;
  document.querySelector("#cartItems").hidden = quantity === 0;
  document.querySelector("#drawerFooter").hidden = quantity === 0;
  document.querySelector("#cartSubtotal").textContent = formatPrice(cartSubtotal());
  const total = cartSubtotal() + (selectedShipping?.price || 0);
  document.querySelector("#cartTotal").textContent = formatPrice(total);
  document.querySelector("#shippingTotalRow").hidden = !selectedShipping;
  if (selectedShipping) document.querySelector("#shippingCost").textContent = formatPrice(selectedShipping.price);
  document.querySelector("#shippingMessage").textContent = selectedShipping
    ? `${selectedShipping.name} · ${selectedShipping.days ? `${selectedShipping.days} dia(s) úteis` : "prazo da transportadora"}`
    : "Informe o CEP de entrega para consultar transportadoras e prazos.";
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
        if (accountDialog.open && currentUser) showProfile();
      });
    }
  } catch { /* As telas seguem abertas e mostram que falta configurar o servidor. */ }
  updateAccountButtons();
}
function updateAccountButtons() {
  const name = currentUser?.user_metadata?.full_name?.split(" ")[0];
  document.querySelector("#openAccount").textContent = currentUser ? (name || "Minha conta") : "Entrar";
  document.querySelector("#createAccount").hidden = Boolean(currentUser);
}
function setAccountMessage(message, isError = false) {
  accountMessage.textContent = message;
  accountMessage.classList.toggle("is-error", isError);
}
function openAccount(mode = "signin") {
  accountDialog.showModal();
  setAccountMessage("");
  if (currentUser) showProfile();
  else showAuth(mode);
}
function showAuth(mode) {
  document.querySelector("#authPanel").hidden = false;
  document.querySelector("#profilePanel").hidden = true;
  const isSignup = mode === "signup";
  document.querySelector("#signInForm").hidden = isSignup;
  document.querySelector("#signUpForm").hidden = !isSignup;
  document.querySelector("#accountTitle").textContent = isSignup ? "Crie sua conta" : "Acesse sua conta";
  document.querySelector("#switchAccountMode").innerHTML = isSignup ? 'Já tem conta? <strong>Entrar</strong>' : 'Ainda não tem conta? <strong>Criar conta</strong>';
  if (!supabase) setAccountMessage("A conexão de contas ainda precisa ser configurada no servidor.", true);
}
async function showProfile() {
  document.querySelector("#authPanel").hidden = true;
  document.querySelector("#profilePanel").hidden = false;
  document.querySelector("#profileGreeting").textContent = `Olá, ${currentUser?.user_metadata?.full_name?.split(" ")[0] || "colecionador"}`;
  setAccountMessage("");
  if (!supabase || !currentUser) return;
  const { data } = await supabase.from("profiles").select("full_name,phone,postal_code,street,address_number,city,state").eq("id", currentUser.id).maybeSingle();
  if (data) for (const [key, value] of Object.entries(data)) {
    const field = document.querySelector(`#profileForm [name="${key}"]`);
    if (field) field.value = value || "";
  }
  loadOrders();
}
async function loadOrders() {
  const list = document.querySelector("#orderList");
  if (!session?.access_token) { list.innerHTML = "<p>Entre para ver seus pedidos.</p>"; return; }
  list.innerHTML = "<p>Carregando pedidos…</p>";
  try {
    const response = await fetch("/api/orders", { headers: { Authorization: `Bearer ${session.access_token}` } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui carregar os pedidos.");
    if (!result.orders.length) { list.innerHTML = "<p>Você ainda não tem pedidos.</p>"; return; }
    list.innerHTML = result.orders.map(order => `<article class="order-card"><div><strong>Pedido ${safeText(order.id.slice(0, 8).toUpperCase())}</strong><small>${new Date(order.created_at).toLocaleDateString("pt-BR")} · ${safeText(order.status)}</small></div><b>${formatPrice(order.total)}</b></article>`).join("");
  } catch (error) { list.innerHTML = `<p>${safeText(error.message)}</p>`; }
}
function cleanZip(value) { return String(value || "").replace(/\D/g, "").slice(0, 8); }
function showShippingOptions(result) {
  const options = result.options || [];
  const holder = document.querySelector("#shippingResults");
  if (!options.length) { holder.innerHTML = "<p class=shipping-error>Nenhuma opção de entrega disponível.</p>"; return; }
  holder.innerHTML = `<p class="shipping-result-title">${options.length} opções de entrega</p>${options.map(option => `<label class="shipping-option"><input type="radio" name="shippingOption" value="${safeText(option.serviceId)}" data-price="${Number(option.price)}" data-name="${safeText(`${option.company} · ${option.serviceName}`)}" data-days="${Number(option.deliveryDays)}" /><span><strong>${safeText(option.company)} · ${safeText(option.serviceName)}</strong><small>${option.deliveryDays ? `${option.deliveryDays} dia(s) úteis` : "Prazo informado pela transportadora"}</small></span><b>${formatPrice(option.price)}</b></label>`).join("")}`;
}

document.querySelector("#currentYear").textContent = new Date().getFullYear();
renderProducts();
renderCart();
const authReady = initializeAuth();
refreshStoreData();

filterButtons.forEach(button => button.addEventListener("click", () => setFilter(button.dataset.filter)));
searchInput.addEventListener("input", renderProducts);
grid.addEventListener("click", event => {
  const button = event.target.closest("[data-add]");
  if (!button) return;
  const product = products.find(item => item.id === button.dataset.add);
  if (!product) return;
  if (product.stock !== null && Number(cart[product.id] || 0) >= Number(product.stock)) return showToast("Não há mais unidades disponíveis desse item.");
  cart[product.id] = (cart[product.id] || 0) + 1;
  resetShipping(); saveCart(); renderCart();
  showToast("Adicionado à sua sacola ✦");
});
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
  if (!cartQuantity()) return showToast("Coloque produtos na sacola primeiro.");
  const postalCode = cleanZip(document.querySelector("#destinationZip").value);
  const button = document.querySelector("#quoteButton");
  const resultHolder = document.querySelector("#shippingResults");
  if (postalCode.length !== 8) { resultHolder.innerHTML = "<p class=shipping-error>Digite um CEP válido com 8 números.</p>"; return; }
  button.disabled = true; button.textContent = "Consultando…";
  resultHolder.innerHTML = "<p>Consultando opções de entrega…</p>";
  selectedShipping = null; shippingQuote = null; renderCart();
  try {
    const response = await fetch("/api/shipping/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postalCode, items: cartLines().map(line => ({ id: line.product.id, quantity: line.quantity })) }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui consultar o frete.");
    shippingQuote = result;
    showShippingOptions(result);
  } catch (error) {
    resultHolder.innerHTML = `<p class="shipping-error">${safeText(error.message)}</p>`;
  } finally { button.disabled = false; button.textContent = "Calcular"; }
});
document.querySelector("#shippingResults").addEventListener("change", event => {
  const input = event.target.closest('input[name="shippingOption"]');
  if (!input || !shippingQuote) return;
  selectedShipping = { quoteId: shippingQuote.quoteId, serviceId: input.value, price: Number(input.dataset.price), name: input.dataset.name, days: Number(input.dataset.days) };
  renderCart();
});
document.querySelector("#openCart").addEventListener("click", openCart);
document.querySelector("#closeCart").addEventListener("click", closeCart);
document.querySelector("#cartBackdrop").addEventListener("click", closeCart);
document.querySelector("#continueShopping").addEventListener("click", closeCart);
document.querySelector("#sortButton").addEventListener("click", event => {
  sortByPrice = !sortByPrice;
  event.currentTarget.innerHTML = sortByPrice ? 'Menor preço <span aria-hidden="true">↕</span>' : 'Destaques <span aria-hidden="true">⌄</span>';
  renderProducts();
});
document.querySelector("#clearFilters").addEventListener("click", () => { searchInput.value = ""; setFilter("todos"); });
document.querySelectorAll("[data-nav-filter], [data-banner-filter]").forEach(link => link.addEventListener("click", () => setFilter(link.dataset.navFilter || link.dataset.bannerFilter)));

document.querySelector("#openAccount").addEventListener("click", () => openAccount());
document.querySelector("#createAccount").addEventListener("click", () => openAccount("signup"));
document.querySelectorAll("[data-footer-account]").forEach(button => button.addEventListener("click", () => openAccount()));
document.querySelectorAll("[data-footer-cart]").forEach(button => button.addEventListener("click", () => openCart()));
document.querySelector("#closeAccount").addEventListener("click", () => accountDialog.close());
document.querySelector("#switchAccountMode").addEventListener("click", () => showAuth(document.querySelector("#signInForm").hidden ? "signin" : "signup"));
accountDialog.addEventListener("click", event => { if (event.target === accountDialog) accountDialog.close(); });
document.querySelector("#signInForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!supabase) return showAuth("signin");
  const form = new FormData(event.currentTarget);
  const { error } = await supabase.auth.signInWithPassword({ email: form.get("email"), password: form.get("password") });
  if (error) setAccountMessage(error.message, true); else setAccountMessage("Você entrou na sua conta.");
});
document.querySelector("#signUpForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!supabase) return showAuth("signup");
  const form = new FormData(event.currentTarget);
  const { data, error } = await supabase.auth.signUp({ email: form.get("email"), password: form.get("password"), options: { data: { full_name: form.get("full_name") } } });
  if (error) setAccountMessage(error.message, true);
  else if (data.session) setAccountMessage("Conta criada. Seus dados já estão salvos.");
  else setAccountMessage("Conta criada. Confira seu e-mail para confirmar o cadastro.");
});
document.querySelector("#profileForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!supabase || !currentUser) return;
  const form = new FormData(event.currentTarget);
  const values = Object.fromEntries(["full_name", "phone", "postal_code", "street", "address_number", "city", "state"].map(key => [key, String(form.get(key) || "").trim()]));
  const { error } = await supabase.from("profiles").update(values).eq("id", currentUser.id);
  if (error) setAccountMessage(error.message, true);
  else { setAccountMessage("Dados salvos no seu perfil."); document.querySelector("#destinationZip").value = values.postal_code; }
});
document.querySelector("#signOutButton").addEventListener("click", async () => { if (supabase) await supabase.auth.signOut(); accountDialog.close(); });
document.querySelector("#checkoutButton").addEventListener("click", async () => {
  if (!cartQuantity()) return;
  if (!currentUser || !session) { closeCart(); openAccount("signin"); setAccountMessage("Entre ou crie sua conta para acompanhar este pedido."); return; }
  if (!selectedShipping) return showToast("Calcule e escolha uma opção de entrega.");
  const button = document.querySelector("#checkoutButton");
  button.disabled = true; button.textContent = "Abrindo pagamento…";
  try {
    const response = await fetch("/api/checkout", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ items: cartLines().map(line => ({ id: line.product.id, quantity: line.quantity })), quoteId: selectedShipping.quoteId, serviceId: selectedShipping.serviceId }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não consegui iniciar o pagamento.");
    window.location.assign(result.checkoutUrl);
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; button.innerHTML = 'Continuar para pagamento <span aria-hidden="true">→</span>'; }
});

let slideElements = [...document.querySelectorAll(".promo-slide")];
let slideDots = [...document.querySelectorAll("#slideDots button")];
let activeSlide = 0;
let slidesPaused = false;
function showSlide(index) {
  activeSlide = (index + slideElements.length) % slideElements.length;
  slideElements.forEach((slide, i) => slide.classList.toggle("is-active", i === activeSlide));
  slideDots.forEach((dot, i) => dot.classList.toggle("is-active", i === activeSlide));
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
    const slide = document.createElement("article");
    slide.className = "promo-slide promo-image-slide";
    slide.dataset.managedBanner = String(banner.id);
    const link = document.createElement("a");
    link.className = "promo-image-link";
    const destination = String(banner.linkUrl || "#catalogo");
    link.href = destination.startsWith("#") || (destination.startsWith("/") && !destination.startsWith("//")) || /^https?:\/\//i.test(destination) ? destination : "#catalogo";
    link.setAttribute("aria-label", `Ver destaque: ${banner.title || "Akari Cards"}`);
    const image = document.createElement("img");
    image.src = banner.imageUrl;
    image.alt = banner.altText || banner.title || "Banner da Akari Cards";
    image.loading = "lazy";
    link.append(image); slide.append(link); track.append(slide);
    const dot = document.createElement("button");
    dot.type = "button"; dot.setAttribute("aria-label", `Banner ${slideElements.length + 1}: ${banner.title || "destaque"}`);
    dots.append(dot);
    slideElements = [...document.querySelectorAll(".promo-slide")];
  }
  bindSlideDots();
}
document.querySelector("#toggleSlides").addEventListener("click", event => {
  slidesPaused = !slidesPaused;
  event.currentTarget.textContent = slidesPaused ? "▶" : "Ⅱ";
  event.currentTarget.setAttribute("aria-label", slidesPaused ? "Retomar banners" : "Pausar banners");
});
setInterval(() => { if (!slidesPaused && !document.hidden) showSlide(activeSlide + 1); }, 6000);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.querySelector("#cartDrawer").classList.contains("is-open")) closeCart();
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); searchInput.focus(); }
});

const params = new URLSearchParams(location.search);
if (params.get("integration") === "connected") showToast("Melhor Envio conectado à loja.");
if (params.has("integration")) history.replaceState({}, "", location.pathname);
if (params.has("pagamento")) authReady.then(() => confirmPaymentReturn(params));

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
