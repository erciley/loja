import "dotenv/config";
import express from "express";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { products } from "./products.js";

const app = express();
const port = Number(process.env.PORT || 8787);
const here = path.dirname(fileURLToPath(import.meta.url));
const orderProductById = new Map(products.map(product => [product.id, product]));
const authStates = new Map();

app.use(express.json({ limit: "32kb" }));

function getAdmin() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error("Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env.");
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
}

function getPublicSupabase() {
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!process.env.SUPABASE_URL || !publishableKey) throw new Error("Configure SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY no .env.");
  return createClient(process.env.SUPABASE_URL, publishableKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function currentUser(req) {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const { data, error } = await getPublicSupabase().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

function requireUser(handler) {
  return async (req, res) => {
    try {
      const user = await currentUser(req);
      if (!user) return res.status(401).json({ error: "Entre na sua conta para continuar." });
      req.user = user;
      return await handler(req, res);
    } catch (error) {
      return res.status(500).json({ error: error.message || "Não foi possível validar sua conta." });
    }
  };
}

function getMeBase() {
  return process.env.ME_ENVIRONMENT === "production" ? "https://melhorenvio.com.br" : "https://sandbox.melhorenvio.com.br";
}

function meHeaders(token, json = true) {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    Accept: "application/json",
    ...(json ? { "Content-Type": "application/json" } : {}),
    "User-Agent": `${process.env.STORE_NAME || "Colecao Viva"} (${process.env.STORE_SUPPORT_EMAIL || "suporte@example.com"})`
  };
}

async function saveMeToken(tokenResponse) {
  const admin = getAdmin();
  const tokenRow = {
    provider: "melhorenvio",
    access_token: tokenResponse.access_token,
    refresh_token: tokenResponse.refresh_token,
    expires_at: new Date(Date.now() + Number(tokenResponse.expires_in || 2592000) * 1000).toISOString()
  };
  const { error } = await admin.from("integration_tokens").upsert(tokenRow, { onConflict: "provider" });
  if (error) throw new Error(`Não consegui guardar a conexão do Melhor Envio: ${error.message}`);
}

async function exchangeMeToken(fields) {
  const { ME_CLIENT_ID, ME_CLIENT_SECRET, ME_REDIRECT_URI } = process.env;
  if (!ME_CLIENT_ID || !ME_CLIENT_SECRET || !ME_REDIRECT_URI) throw new Error("Configure as credenciais do aplicativo Melhor Envio no .env.");
  const response = await fetch(`${getMeBase()}/oauth/token`, {
    method: "POST",
    headers: meHeaders("", false),
    body: new URLSearchParams({ client_id: ME_CLIENT_ID, client_secret: ME_CLIENT_SECRET, redirect_uri: ME_REDIRECT_URI, ...fields })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(data.message || "O Melhor Envio não autorizou a conexão.");
  return data;
}

async function getMeToken() {
  const admin = getAdmin();
  const { data, error } = await admin.from("integration_tokens").select("access_token,refresh_token,expires_at").eq("provider", "melhorenvio").maybeSingle();
  if (error) throw new Error(`Não consegui ler a conexão do Melhor Envio: ${error.message}`);
  if (!data) throw new Error("Conecte sua conta do Melhor Envio antes de calcular o frete.");
  if (new Date(data.expires_at).getTime() < Date.now() + 120000) {
    const refreshed = await exchangeMeToken({ grant_type: "refresh_token", refresh_token: data.refresh_token });
    await saveMeToken(refreshed);
    return refreshed.access_token;
  }
  return data.access_token;
}

function formatError(error) {
  const message = error?.message || "Não foi possível concluir esta etapa.";
  return message.length > 250 ? `${message.slice(0, 247)}...` : message;
}

app.get("/api/config", async (_req, res) => {
  let shippingConnected = false;
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const admin = getAdmin();
      const { data } = await admin.from("integration_tokens").select("provider").eq("provider", "melhorenvio").maybeSingle();
      shippingConnected = Boolean(data);
    } catch { /* O painel informa que falta configurar Supabase. */ }
  }
  res.json({
    supabaseUrl: process.env.SUPABASE_URL || "",
    supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "",
    originCep: process.env.STORE_ORIGIN_CEP || "69048040",
    authReady: Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY)),
    shippingReady: shippingConnected,
    paymentReady: Boolean(process.env.INFINITEPAY_HANDLE && process.env.INFINITEPAY_API_KEY)
  });
});

app.post("/api/integrations/melhor-envio/start", async (req, res) => {
  const suppliedKey = req.get("x-setup-key");
  if (!process.env.STORE_SETUP_KEY || suppliedKey !== process.env.STORE_SETUP_KEY) return res.status(403).json({ error: "Chave de configuração inválida." });
  if (!process.env.ME_CLIENT_ID || !process.env.ME_CLIENT_SECRET || !process.env.ME_REDIRECT_URI) return res.status(503).json({ error: "Configure as credenciais OAuth do Melhor Envio no .env." });
  const state = crypto.randomBytes(24).toString("hex");
  authStates.set(state, Date.now() + 10 * 60 * 1000);
  const authorize = new URL(`${getMeBase()}/oauth/authorize`);
  authorize.searchParams.set("client_id", process.env.ME_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", process.env.ME_REDIRECT_URI);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("scope", "shipping-calculate");
  res.json({ authorizeUrl: authorize.toString() });
});

app.get("/api/integrations/melhor-envio/callback", async (req, res) => {
  const state = String(req.query.state || "");
  const expiresAt = authStates.get(state);
  authStates.delete(state);
  const returnTo = process.env.PUBLIC_SITE_URL || "http://localhost:8787";
  if (!expiresAt || expiresAt < Date.now()) return res.redirect(`${returnTo}/?integration=expired`);
  if (req.query.error || !req.query.code) return res.redirect(`${returnTo}/?integration=denied`);
  try {
    const token = await exchangeMeToken({ grant_type: "authorization_code", code: String(req.query.code) });
    await saveMeToken(token);
    res.redirect(`${returnTo}/?integration=connected`);
  } catch (error) {
    res.redirect(`${returnTo}/?integration=error`);
  }
});

app.post("/api/shipping/quote", async (req, res) => {
  try {
    const postalCode = String(req.body.postalCode || "").replace(/\D/g, "");
    if (!/^\d{8}$/.test(postalCode)) return res.status(400).json({ error: "Digite um CEP válido com 8 números." });
    const lines = Array.isArray(req.body.items) ? req.body.items : [];
    const quoteProducts = lines.map(line => {
      const product = orderProductById.get(String(line.id));
      const quantity = Math.max(0, Math.min(30, Math.floor(Number(line.quantity))));
      if (!product || !quantity) return null;
      return {
        id: product.id,
        width: product.shipping.width,
        height: product.shipping.height,
        length: product.shipping.length,
        weight: product.shipping.weight,
        insurance_value: product.price,
        quantity
      };
    }).filter(Boolean);
    if (!quoteProducts.length) return res.status(400).json({ error: "Adicione produtos antes de calcular o frete." });
    const token = await getMeToken();
    const response = await fetch(`${getMeBase()}/api/v2/me/shipment/calculate`, {
      method: "POST",
      headers: meHeaders(token),
      body: JSON.stringify({
        from: { postal_code: String(process.env.STORE_ORIGIN_CEP || "69048040").replace(/\D/g, "") },
        to: { postal_code: postalCode },
        products: quoteProducts,
        options: { receipt: false, own_hand: false }
      })
    });
    const responseData = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(responseData.message || "O Melhor Envio não retornou uma cotação. Confira o CEP e os dados dos produtos.");
    const options = (Array.isArray(responseData) ? responseData : []).filter(item => item.custom_price && !item.error).map(item => ({
      serviceId: String(item.id),
      serviceName: item.name || "Entrega",
      company: item.company?.name || "Transportadora",
      price: Number(item.custom_price),
      deliveryDays: Number(item.custom_delivery_time || item.delivery_time || 0)
    })).filter(item => Number.isFinite(item.price) && item.price >= 0).sort((a, b) => a.price - b.price);
    if (!options.length) throw new Error("Não encontrei opções de entrega para este CEP.");
    const quoteId = crypto.randomUUID();
    const quotedItems = quoteProducts.map(product => ({ id: product.id, quantity: product.quantity })).sort((a, b) => a.id.localeCompare(b.id));
    const { error } = await getAdmin().from("shipping_quotes").insert({ id: quoteId, postal_code: postalCode, items: quotedItems, options, expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString() });
    if (error) throw new Error(`Não consegui guardar a cotação: ${error.message}`);
    res.json({ quoteId, options });
  } catch (error) {
    res.status(503).json({ error: formatError(error) });
  }
});

app.post("/api/checkout", requireUser(async (req, res) => {
  try {
    if (!process.env.INFINITEPAY_HANDLE || !process.env.INFINITEPAY_API_KEY) return res.status(503).json({ error: "Configure a InfiniteTag e a API Key da InfinitePay no servidor antes de receber pagamentos." });
    const lines = Array.isArray(req.body.items) ? req.body.items : [];
    const cartLines = lines.map(line => {
      const product = orderProductById.get(String(line.id));
      const quantity = Math.max(0, Math.min(30, Math.floor(Number(line.quantity))));
      return product && quantity ? { product, quantity } : null;
    }).filter(Boolean);
    if (!cartLines.length) return res.status(400).json({ error: "Sua sacola está vazia." });
    const quoteId = String(req.body.quoteId || "");
    const serviceId = String(req.body.serviceId || "");
    const admin = getAdmin();
    const { data: quote, error: quoteError } = await admin.from("shipping_quotes").select("id,postal_code,items,options,expires_at").eq("id", quoteId).maybeSingle();
    if (quoteError || !quote || new Date(quote.expires_at).getTime() < Date.now()) return res.status(400).json({ error: "A cotação venceu. Calcule o frete novamente." });
    const checkoutItems = cartLines.map(({ product, quantity }) => ({ id: product.id, quantity })).sort((a, b) => a.id.localeCompare(b.id));
    const itemKey = items => items.map(item => `${item.id}:${item.quantity}`).join("|");
    if (itemKey(checkoutItems) !== itemKey(quote.items)) return res.status(400).json({ error: "Sua sacola mudou. Calcule o frete novamente." });
    const selectedOption = quote.options.find(option => option.serviceId === serviceId);
    if (!selectedOption) return res.status(400).json({ error: "Escolha uma das opções de frete calculadas." });
    const profileResult = await admin.from("profiles").select("full_name,phone,postal_code,street,address_number,city,state").eq("id", req.user.id).maybeSingle();
    const profile = profileResult.data || {};
    const profileCep = String(profile.postal_code || "").replace(/\D/g, "");
    if (profileCep !== String(quote.postal_code).replace(/\D/g, "") || !profile.street || !profile.address_number || !profile.city || !profile.state) {
      return res.status(400).json({ error: "Complete seu endereço no perfil com o mesmo CEP usado no cálculo do frete antes de pagar." });
    }
    const subtotal = cartLines.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
    const total = subtotal + selectedOption.price;
    const { data: order, error: orderError } = await admin.from("orders").insert({
      user_id: req.user.id,
      status: "pending",
      subtotal,
      shipping_cost: selectedOption.price,
      total,
      shipping_service: `${selectedOption.company} · ${selectedOption.serviceName}`,
      destination_postal_code: quote.postal_code
    }).select("id").single();
    if (orderError) throw new Error(`Não consegui registrar o pedido: ${orderError.message}`);
    const orderItems = cartLines.map(({ product, quantity }) => ({ order_id: order.id, product_id: product.id, title: product.name, quantity, unit_price: product.price }));
    const { error: itemsError } = await admin.from("order_items").insert(orderItems);
    if (itemsError) throw new Error(`Não consegui salvar os produtos do pedido: ${itemsError.message}`);
    const publicUrl = process.env.PUBLIC_SITE_URL || "http://localhost:8787";
    const phoneDigits = String(profile.phone || "").replace(/\D/g, "");
    const phoneNumber = phoneDigits ? (phoneDigits.startsWith("55") ? `+${phoneDigits}` : `+55${phoneDigits}`) : undefined;
    const paymentItems = cartLines.map(({ product, quantity }) => ({ description: product.name, quantity, price: Math.round(product.price * 100) }));
    paymentItems.push({ description: `Entrega · ${selectedOption.company} · ${selectedOption.serviceName}`, quantity: 1, price: Math.round(selectedOption.price * 100) });
    const linkPayload = {
      handle: process.env.INFINITEPAY_HANDLE,
      order_nsu: order.id,
      redirect_url: `${publicUrl}/?pagamento=retorno`,
      webhook_url: `${publicUrl}/api/webhooks/infinitepay`,
      items: paymentItems,
      customer: { name: profile.full_name || req.user.user_metadata?.full_name || "Cliente", email: req.user.email, ...(phoneNumber ? { phone_number: phoneNumber } : {}) }
    };
    const linkHeaders = { "Content-Type": "application/json", "X-Api-Key": process.env.INFINITEPAY_API_KEY };
    linkPayload.address = { cep: profileCep, street: profile.street, number: profile.address_number, city: profile.city, state: profile.state };
    linkPayload.options = { single_payment: true, require_delivery_address: true };
    const linkResponse = await fetch("https://api.checkout.infinitepay.io/links", {
      method: "POST",
      headers: linkHeaders,
      body: JSON.stringify(linkPayload)
    });
    const link = await linkResponse.json().catch(() => ({}));
    const checkoutUrl = link.url || link.checkout_url;
    if (!linkResponse.ok || !checkoutUrl) throw new Error(link.message || "A InfinitePay não conseguiu criar o link de pagamento.");
    await admin.from("orders").update({ infinitepay_link_url: checkoutUrl }).eq("id", order.id);
    res.json({ checkoutUrl, orderId: order.id });
  } catch (error) {
    res.status(503).json({ error: formatError(error) });
  }
}));

app.get("/api/orders", requireUser(async (req, res) => {
  const { data, error } = await getAdmin().from("orders").select("id,status,subtotal,shipping_cost,total,shipping_service,destination_postal_code,created_at,order_items(title,quantity,unit_price)").eq("user_id", req.user.id).order("created_at", { ascending: false }).limit(30);
  if (error) return res.status(500).json({ error: "Não consegui carregar seus pedidos." });
  res.json({ orders: data || [] });
}));

async function confirmInfinitePayPayment(orderNsu, transactionNsu, invoiceSlug, userId = null) {
  const admin = getAdmin();
  const { data: order, error } = await admin.from("orders").select("id,user_id,total,status").eq("id", orderNsu).maybeSingle();
  if (error || !order || (userId && order.user_id !== userId)) return { found: false };
  if (!process.env.INFINITEPAY_HANDLE || !process.env.INFINITEPAY_API_KEY) throw new Error("Configure INFINITEPAY_HANDLE e INFINITEPAY_API_KEY no .env.");
  const headers = { "Content-Type": "application/json", "X-Api-Key": process.env.INFINITEPAY_API_KEY };
  const response = await fetch("https://api.checkout.infinitepay.io/payment_check", {
    method: "POST",
    headers,
    body: JSON.stringify({ handle: process.env.INFINITEPAY_HANDLE, order_nsu: order.id, transaction_nsu: transactionNsu, slug: invoiceSlug })
  });
  const payment = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payment.message || "A InfinitePay não conseguiu confirmar o pagamento.");
  const expectedAmount = Math.round(Number(order.total) * 100);
  const paid = payment.success === true && payment.paid === true && Number(payment.amount) === expectedAmount;
  if (paid) {
    const { error: updateError } = await admin.from("orders").update({
      status: "paid",
      infinitepay_transaction_nsu: transactionNsu,
      infinitepay_invoice_slug: invoiceSlug,
      infinitepay_payment_method: payment.capture_method || null
    }).eq("id", order.id);
    if (updateError) throw new Error("Pagamento confirmado, mas não consegui atualizar o pedido.");
  }
  return { found: true, paid, status: paid ? "paid" : order.status };
}

app.post("/api/orders/confirm-payment", requireUser(async (req, res) => {
  const { order_nsu: orderNsu, transaction_nsu: transactionNsu, slug } = req.body || {};
  if (!orderNsu || !transactionNsu || !slug) return res.status(400).json({ error: "Faltam dados de confirmação da InfinitePay." });
  try {
    const result = await confirmInfinitePayPayment(String(orderNsu), String(transactionNsu), String(slug), req.user.id);
    if (!result.found) return res.status(404).json({ error: "Pedido não encontrado na sua conta." });
    res.json(result);
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

app.post("/api/webhooks/infinitepay", async (req, res) => {
  const { order_nsu: orderNsu, transaction_nsu: transactionNsu, invoice_slug: invoiceSlug } = req.body || {};
  if (!orderNsu || !transactionNsu || !invoiceSlug) return res.status(400).send("Dados de pagamento ausentes");
  try {
    const result = await confirmInfinitePayPayment(String(orderNsu), String(transactionNsu), String(invoiceSlug));
    if (!result.found) return res.status(200).send("Pedido não encontrado");
    res.status(200).send("ok");
  } catch {
    res.status(503).send("Não foi possível confirmar agora");
  }
});

const publicFiles = new Map([["/", "index.html"], ["/index.html", "index.html"], ["/styles.css", "styles.css"], ["/app.js", "app.js"], ["/products.js", "products.js"], ["/integracoes.html", "integracoes.html"], ["/integracoes.js", "integracoes.js"]]);
for (const [route, file] of publicFiles) app.get(route, (_req, res) => res.sendFile(path.join(here, file)));
app.listen(port, () => console.log(`Loja disponível em http://localhost:${port}`));
