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
const authStates = new Map();

app.use(express.json({ limit: "10mb" }));

function getAdmin() {
  const { SUPABASE_URL } = process.env;
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SUPABASE_URL || !secretKey) throw new Error("Configure SUPABASE_URL e SUPABASE_SECRET_KEY no servidor.");
  return createClient(SUPABASE_URL, secretKey, { auth: { autoRefreshToken: false, persistSession: false } });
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

function requireAdmin(handler) {
  return requireUser(async (req, res) => {
    const allowedEmails = String(process.env.STORE_ADMIN_EMAIL || "").split(",").map(email => email.trim().toLowerCase()).filter(Boolean);
    if (!allowedEmails.length) return res.status(503).json({ error: "O e-mail de acesso ao painel ainda não foi configurado no servidor." });
    if (!allowedEmails.includes(String(req.user.email || "").toLowerCase())) return res.status(403).json({ error: "Esta conta não tem acesso ao painel da loja." });
    return handler(req, res);
  });
}

function formatProduct(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    category: row.category,
    categoryLabel: row.category_label,
    catalogSection: row.catalog_section || "produtos",
    language: row.language || "",
    condition: row.condition || "",
    isNew: Boolean(row.is_new),
    price: Number(row.price),
    tag: row.tag || "",
    tagType: row.tag_type || "",
    mark: row.mark || "✦",
    art: Array.isArray(row.art) && row.art.length === 2 ? row.art : ["#b4a7f3", "#6b5bbb"],
    shipping: row.shipping || { width: 11, height: 17, length: 3, weight: 0.08 },
    stock: row.stock === null || row.stock === undefined ? null : Number(row.stock),
    imageUrl: row.image_url || "",
    collectionId: row.collection_id || "",
    active: row.is_active !== false,
    createdAt: row.created_at || "",
    sortOrder: Number(row.sort_order) || 0
  };
}

function missingPanelTable(error) {
  return error?.code === "42P01" || error?.code === "PGRST205" || error?.message?.includes("Could not find the table");
}

function missingMobileBannerColumn(error) {
  return error?.code === "42703" || error?.code === "PGRST204" || error?.message?.includes("mobile_image_url");
}

function mobileBannerSchemaMessage() {
  return "O Supabase ainda não tem a coluna da imagem para celular. No projeto correto, abra SQL Editor → New query e execute supabase/mobile-banner.sql (ALTER TABLE public.store_banners ADD COLUMN IF NOT EXISTS mobile_image_url text NOT NULL DEFAULT '';). Depois atualize o painel e salve novamente. Se não for executar agora, desmarque a opção de imagem mobile.";
}

function formatCollection(row) {
  return { id: row.id, name: row.name, slug: row.slug, description: row.description || "", code: row.set_code || "", language: row.language || "", releaseYear: Number(row.release_year) || (row.release_date ? Number(String(row.release_date).slice(0, 4)) : null), releaseDate: row.release_date || "", cardCount: row.card_count === null || row.card_count === undefined ? null : Number(row.card_count), imageUrl: row.image_url || "", active: row.is_active !== false, sortOrder: Number(row.sort_order) || 0 };
}

function cleanCollectionInput(body = {}, partial = false) {
  const fields = {};
  const include = key => !partial || Object.hasOwn(body, key);
  const name = String(body.name || "").trim().slice(0, 120);
  if (include("name")) fields.name = name;
  if (include("slug") || (!partial && !body.slug)) fields.slug = slugify(body.slug || name);
  if (include("description")) fields.description = String(body.description || "").trim().slice(0, 500);
  if (include("imageUrl")) fields.image_url = String(body.imageUrl || "").trim().slice(0, 1000);
  if (include("code")) fields.set_code = String(body.code || "").trim().slice(0, 24);
  if (include("language")) {
    const language = String(body.language || "").trim();
    if (!["", "pt", "en", "ja", "zh"].includes(language)) throw new Error("Escolha um idioma válido para a coleção.");
    fields.language = language;
  }
  if (include("releaseYear")) {
    const year = body.releaseYear === "" || body.releaseYear === null || body.releaseYear === undefined ? null : Number(body.releaseYear);
    if (year !== null && (!Number.isInteger(year) || year < 1990 || year > 2100)) throw new Error("Informe um ano de lançamento válido.");
    fields.release_year = year;
  }
  if (include("releaseDate")) {
    const date = String(body.releaseDate || "").trim();
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))) throw new Error("Informe uma data de lançamento válida.");
    fields.release_date = date || null;
  }
  if (include("cardCount")) {
    const count = body.cardCount === "" || body.cardCount === null || body.cardCount === undefined ? null : Number(body.cardCount);
    if (count !== null && (!Number.isInteger(count) || count < 0)) throw new Error("A quantidade de cartas precisa ser um número inteiro maior ou igual a zero.");
    fields.card_count = count;
  }
  if (include("active")) fields.is_active = body.active !== false;
  if (include("sortOrder")) fields.sort_order = Math.max(0, Math.min(999, Number(body.sortOrder) || 0));
  return fields;
}
function collectionWriteError(error) {
  if (["42703", "PGRST204"].includes(error?.code) || /column .*store_collections|column .*does not exist/i.test(String(error?.message || ""))) return "Atualize as colunas das coleções no Supabase executando supabase/collections-metadata.sql.";
  if (String(error?.message || "").includes("duplicate key")) return "Já existe uma coleção com esse endereço curto.";
  return formatError(error);
}

async function getStoreProducts() {
  const { data, error } = await getAdmin().from("store_products").select("*").eq("is_active", true).order("sort_order", { ascending: true }).order("name", { ascending: true });
  if (error) {
    if (missingPanelTable(error)) return products.map(product => ({ ...product, description: "", catalogSection: ["protecao", "organizacao"].includes(product.category) ? "protecao" : "produtos", language: "", condition: "", isNew: product.tagType === "new", stock: null, imageUrl: "", collectionId: "", active: true }));
    throw new Error(`Não consegui carregar os produtos: ${error.message}`);
  }
  return (data || []).map(formatProduct);
}

const fallbackBanners = [{ id: "reinado-delta", title: "Reino Delta", altText: "Coleção Mega Evolução: Reino Delta. Booster Box, Blister Triplo e Combo disponíveis na Akari Cards.", imageUrl: "/banner-reinado-delta.png", mobileImageUrl: "", linkUrl: "/catalogo" }];

async function getStoreBanners() {
  const admin = getAdmin();
  let { data, error } = await admin.from("store_banners").select("id,title,alt_text,image_url,mobile_image_url,link_url,collection_id").eq("is_active", true).order("sort_order", { ascending: true });
  if (error && missingMobileBannerColumn(error)) {
    ({ data, error } = await admin.from("store_banners").select("id,title,alt_text,image_url,link_url,collection_id").eq("is_active", true).order("sort_order", { ascending: true }));
  }
  if (error) {
    if (missingPanelTable(error)) return fallbackBanners;
    throw new Error(`Não consegui carregar os banners: ${error.message}`);
  }
  const collectionIds = [...new Set((data || []).map(row => row.collection_id).filter(Boolean))];
  let collectionById = new Map();
  if (collectionIds.length) {
    const { data: collectionRows, error: collectionError } = await admin.from("store_collections").select("id,slug").in("id", collectionIds);
    if (collectionError) throw new Error(`Não consegui carregar a coleção dos banners: ${collectionError.message}`);
    collectionById = new Map((collectionRows || []).map(row => [row.id, row.slug]));
  }
  return (data || []).map(row => ({ id: row.id, title: row.title, altText: row.alt_text, imageUrl: row.image_url, mobileImageUrl: row.mobile_image_url || "", linkUrl: row.link_url || "/catalogo", collectionId: row.collection_id || "", collectionSlug: collectionById.get(row.collection_id) || "" }));
}

function cleanProductInput(body = {}) {
  const id = String(body.id || "").trim().toLowerCase();
  const name = String(body.name || "").trim();
  const category = String(body.category || "").trim();
  const categoryLabel = String(body.categoryLabel || "").trim();
  const catalogSection = String(body.catalogSection || "produtos").trim();
  const language = String(body.language || "").trim();
  const condition = String(body.condition || "").trim().toUpperCase();
  const isNew = Boolean(body.isNew);
  const price = Number(body.price);
  const stock = body.stock === "" || body.stock === null || body.stock === undefined ? null : Number(body.stock);
  const collectionId = String(body.collectionId || "").trim();
  const shipping = body.shipping || {};
  const art = Array.isArray(body.art) ? body.art.slice(0, 2).map(color => /^#[0-9a-f]{6}$/i.test(String(color)) ? String(color) : "#7564d9") : ["#b4a7f3", "#6b5bbb"];
  if (!/^[a-z0-9][a-z0-9-]{1,79}$/.test(id)) throw new Error("Use um identificador com letras minúsculas, números e hífens.");
  if (!name || !category || !categoryLabel || !Number.isFinite(price) || price < 0) throw new Error("Preencha nome, categoria e preço válido.");
  if (!["produtos", "avulsas", "protecao"].includes(catalogSection)) throw new Error("Escolha uma das categorias do catálogo.");
  if (!["", "ja", "pt", "zh"].includes(language)) throw new Error("Escolha um idioma válido.");
  if (condition && !["NM", "LP", "MP", "HP", "DMG"].includes(condition)) throw new Error("Escolha uma condição válida para a carta.");
  if (catalogSection === "avulsas" && !condition) throw new Error("Informe a condição declarada da carta avulsa.");
  if (stock !== null && (!Number.isInteger(stock) || stock < 0)) throw new Error("O estoque precisa ser um número inteiro igual ou maior que zero.");
  if (collectionId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(collectionId)) throw new Error("Escolha uma coleção válida.");
  const dimensions = { width: Number(shipping.width), height: Number(shipping.height), length: Number(shipping.length), weight: Number(shipping.weight) };
  if (Object.values(dimensions).some(value => !Number.isFinite(value) || value <= 0)) throw new Error("Preencha peso e dimensões de envio com valores maiores que zero.");
  return { id, name, description: String(body.description || "").trim().slice(0, 1500), category, category_label: categoryLabel, catalog_section: catalogSection, language, condition, is_new: isNew, price, tag: String(body.tag || "").trim().slice(0, 50), tag_type: String(body.tagType || "").trim().slice(0, 20), mark: String(body.mark || "✦").slice(0, 8), art, shipping: dimensions, stock, image_url: String(body.imageUrl || "").trim().slice(0, 1000), collection_id: collectionId || null, is_active: body.active !== false };
}

function slugify(value) {
  return String(value || "produto").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "produto";
}

function safeLink(value) {
  const link = String(value || "/catalogo").trim().slice(0, 1000);
  return link.startsWith("#") || (link.startsWith("/") && !link.startsWith("//")) || /^https?:\/\//i.test(link) ? link : "/catalogo";
}

function getMeBase() {
  return process.env.ME_ENVIRONMENT === "production" ? "https://melhorenvio.com.br" : "https://sandbox.melhorenvio.com.br";
}

function meHeaders(token, json = true) {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    Accept: "application/json",
    ...(json ? { "Content-Type": "application/json" } : {}),
    "User-Agent": `${process.env.STORE_NAME || "Akari Cards"} (${process.env.STORE_SUPPORT_EMAIL || "suporte@example.com"})`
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
  if (/unregistered api key|invalid api key/i.test(message)) return "O Supabase não reconheceu a chave secreta do servidor. Gere uma nova Secret key no projeto correto e atualize SUPABASE_SECRET_KEY e SUPABASE_URL na Vercel.";
  return message.length > 250 ? `${message.slice(0, 247)}...` : message;
}

app.get("/api/config", async (_req, res) => {
  let shippingConnected = false;
  if (process.env.SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) {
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
    paymentReady: Boolean(process.env.INFINITEPAY_HANDLE && process.env.INFINITEPAY_API_KEY),
    adminReady: Boolean(process.env.STORE_ADMIN_EMAIL)
  });
});

app.get("/api/products", async (_req, res) => {
  try { res.json({ products: await getStoreProducts() }); }
  catch (error) { res.status(503).json({ error: formatError(error) }); }
});

app.get("/api/banners", async (_req, res) => {
  try { res.json({ banners: await getStoreBanners() }); }
  catch (error) { res.status(503).json({ error: formatError(error) }); }
});

app.get("/api/collections", async (_req, res) => {
  try {
    const { data, error } = await getAdmin().from("store_collections").select("*").eq("is_active", true).order("sort_order", { ascending: true }).order("name", { ascending: true });
    if (error) {
      if (missingPanelTable(error)) return res.json({ collections: [] });
      throw error;
    }
    res.json({ collections: (data || []).map(formatCollection) });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
});

app.get("/api/admin/session", requireAdmin(async (req, res) => {
  res.json({ email: req.user.email, admin: true });
}));

app.get("/api/admin/collections", requireAdmin(async (_req, res) => {
  try {
    const admin = getAdmin();
    const { data, error } = await admin.from("store_collections").select("*").order("sort_order", { ascending: true }).order("name", { ascending: true });
    if (error) throw new Error(missingPanelTable(error) ? "Execute supabase/admin-panel.sql no SQL Editor do Supabase para criar as coleções." : error.message);
    const ids = (data || []).map(item => item.id);
    const [productCount, bannerCount] = ids.length ? await Promise.all([
      admin.from("store_products").select("collection_id").in("collection_id", ids),
      admin.from("store_banners").select("collection_id").in("collection_id", ids)
    ]) : [{ data: [] }, { data: [] }];
    if (productCount.error || bannerCount.error) throw new Error(productCount.error?.message || bannerCount.error?.message);
    const productsPerCollection = new Map();
    const bannersPerCollection = new Map();
    for (const product of productCount.data || []) if (product.collection_id) productsPerCollection.set(product.collection_id, (productsPerCollection.get(product.collection_id) || 0) + 1);
    for (const banner of bannerCount.data || []) if (banner.collection_id) bannersPerCollection.set(banner.collection_id, (bannersPerCollection.get(banner.collection_id) || 0) + 1);
    res.json({ collections: (data || []).map(item => ({ ...formatCollection(item), productCount: productsPerCollection.get(item.id) || 0, bannerCount: bannersPerCollection.get(item.id) || 0 })) });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

app.post("/api/admin/collections", requireAdmin(async (req, res) => {
  let fields;
  try { fields = cleanCollectionInput(req.body); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  if (!fields.name || !fields.slug) return res.status(400).json({ error: "Informe o nome da coleção." });
  const { data, error } = await getAdmin().from("store_collections").insert(fields).select("*").single();
  if (error) return res.status(400).json({ error: missingPanelTable(error) ? "Execute supabase/admin-panel.sql no SQL Editor do Supabase para criar as coleções." : collectionWriteError(error) });
  res.status(201).json({ collection: formatCollection(data) });
}));

app.put("/api/admin/collections/:id", requireAdmin(async (req, res) => {
  let patch;
  try { patch = cleanCollectionInput(req.body, true); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const { data, error } = await getAdmin().from("store_collections").update(patch).eq("id", req.params.id).select("*").maybeSingle();
  if (error) return res.status(400).json({ error: collectionWriteError(error) });
  if (!data) return res.status(404).json({ error: "Coleção não encontrada." });
  res.json({ collection: formatCollection(data) });
}));

app.delete("/api/admin/collections/:id", requireAdmin(async (req, res) => {
  const { error } = await getAdmin().from("store_collections").delete().eq("id", req.params.id);
  if (error) return res.status(503).json({ error: formatError(error) });
  res.json({ ok: true });
}));

app.get("/api/admin/products", requireAdmin(async (_req, res) => {
  try {
    const { data, error } = await getAdmin().from("store_products").select("*").order("sort_order", { ascending: true }).order("name", { ascending: true });
    if (error) throw new Error(error.code === "42P01" || error.code === "PGRST205" ? "A tabela do painel ainda não foi criada. Execute o arquivo supabase/admin-panel.sql no SQL Editor do Supabase." : error.message);
    res.json({ products: (data || []).map(formatProduct) });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

app.post("/api/admin/products", requireAdmin(async (req, res) => {
  try {
    const product = cleanProductInput(req.body);
    const { data, error } = await getAdmin().from("store_products").insert(product).select("*").single();
    if (error) throw new Error(error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : error.message);
    res.status(201).json({ product: formatProduct(data) });
  } catch (error) { res.status(400).json({ error: formatError(error) }); }
}));

app.put("/api/admin/products/:id", requireAdmin(async (req, res) => {
  try {
    const product = cleanProductInput({ ...req.body, id: req.params.id });
    const { data, error } = await getAdmin().from("store_products").update(product).eq("id", product.id).select("*").maybeSingle();
    if (error) throw new Error(error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : error.message);
    if (!data) return res.status(404).json({ error: "Produto não encontrado." });
    res.json({ product: formatProduct(data) });
  } catch (error) { res.status(400).json({ error: formatError(error) }); }
}));

app.delete("/api/admin/products/:id", requireAdmin(async (req, res) => {
  try {
    const { error } = await getAdmin().from("store_products").delete().eq("id", req.params.id);
    if (error) throw new Error(error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : error.message);
    res.json({ ok: true });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

app.put("/api/admin/products/:id/stock", requireAdmin(async (req, res) => {
  const stock = req.body.stock === "" || req.body.stock === null ? null : Number(req.body.stock);
  if (stock !== null && (!Number.isInteger(stock) || stock < 0)) return res.status(400).json({ error: "Informe um estoque inteiro igual ou maior que zero." });
  const { data, error } = await getAdmin().from("store_products").update({ stock }).eq("id", req.params.id).select("id,stock").maybeSingle();
  if (error) return res.status(503).json({ error: error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : formatError(error) });
  if (!data) return res.status(404).json({ error: "Produto não encontrado." });
  res.json({ id: data.id, stock: data.stock });
}));

app.get("/api/admin/banners", requireAdmin(async (_req, res) => {
  try {
    const { data, error } = await getAdmin().from("store_banners").select("*").order("sort_order", { ascending: true }).order("created_at", { ascending: true });
    if (error) throw new Error(error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : error.message);
    res.json({ banners: data || [] });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

app.post("/api/admin/banners", requireAdmin(async (req, res) => {
  const title = String(req.body.title || "").trim();
  const imageUrl = String(req.body.imageUrl || "").trim();
  if (!title || !imageUrl) return res.status(400).json({ error: "Informe um título e escolha a imagem do banner." });
  const collectionId = String(req.body.collectionId || "").trim();
  if (collectionId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(collectionId)) return res.status(400).json({ error: "Escolha uma coleção válida." });
  const row = { title: title.slice(0, 120), alt_text: String(req.body.altText || title).trim().slice(0, 250), image_url: imageUrl.slice(0, 1000), mobile_image_url: String(req.body.mobileImageUrl || "").trim().slice(0, 1000), link_url: safeLink(req.body.linkUrl), collection_id: collectionId || null, is_active: req.body.active !== false, sort_order: Math.max(0, Math.min(999, Number(req.body.sortOrder) || 0)) };
  try {
    const admin = getAdmin();
    let result = await admin.from("store_banners").insert(row).select("*").single();
    if (result.error && missingMobileBannerColumn(result.error) && !row.mobile_image_url) {
      const desktopBanner = { ...row };
      delete desktopBanner.mobile_image_url;
      result = await admin.from("store_banners").insert(desktopBanner).select("*").single();
    }
    const { data, error } = result;
    if (error) throw new Error(missingMobileBannerColumn(error) ? mobileBannerSchemaMessage() : missingPanelTable(error) ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : error.message);
    res.status(201).json({ banner: data });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

app.put("/api/admin/banners/:id", requireAdmin(async (req, res) => {
  const patch = {};
  for (const [input, column, max] of [["title", "title", 120], ["altText", "alt_text", 250], ["imageUrl", "image_url", 1000], ["mobileImageUrl", "mobile_image_url", 1000], ["linkUrl", "link_url", 1000]]) if (req.body[input] !== undefined) patch[column] = String(req.body[input]).trim().slice(0, max);
  if (req.body.linkUrl !== undefined) patch.link_url = safeLink(req.body.linkUrl);
  if (req.body.collectionId !== undefined) {
    const collectionId = String(req.body.collectionId || "").trim();
    if (collectionId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(collectionId)) return res.status(400).json({ error: "Escolha uma coleção válida." });
    patch.collection_id = collectionId || null;
  }
  if (req.body.active !== undefined) patch.is_active = Boolean(req.body.active);
  if (req.body.sortOrder !== undefined) patch.sort_order = Math.max(0, Math.min(999, Number(req.body.sortOrder) || 0));
  const admin = getAdmin();
  let result = await admin.from("store_banners").update(patch).eq("id", req.params.id).select("*").maybeSingle();
  if (result.error && missingMobileBannerColumn(result.error) && !patch.mobile_image_url) {
    delete patch.mobile_image_url;
    result = await admin.from("store_banners").update(patch).eq("id", req.params.id).select("*").maybeSingle();
  }
  const { data, error } = result;
  if (error) return res.status(503).json({ error: missingMobileBannerColumn(error) ? mobileBannerSchemaMessage() : error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : formatError(error) });
  if (!data) return res.status(404).json({ error: "Banner não encontrado." });
  res.json({ banner: data });
}));

app.delete("/api/admin/banners/:id", requireAdmin(async (req, res) => {
  const { error } = await getAdmin().from("store_banners").delete().eq("id", req.params.id);
  if (error) return res.status(503).json({ error: error.code === "42P01" || error.code === "PGRST205" ? "Execute primeiro supabase/admin-panel.sql no SQL Editor do Supabase." : formatError(error) });
  res.json({ ok: true });
}));

app.post("/api/admin/assets", requireAdmin(async (req, res) => {
  const mimeToExtension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
  const contentType = String(req.body.contentType || "").toLowerCase();
  const extension = mimeToExtension[contentType];
  const encoded = String(req.body.base64 || "").replace(/^data:[^,]+,/, "");
  if (!extension || !encoded) return res.status(400).json({ error: "Use uma imagem JPG, PNG, WebP ou AVIF." });
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length || buffer.length > 6 * 1024 * 1024) return res.status(413).json({ error: "A imagem precisa ter até 6 MB." });
  try {
    const client = getAdmin();
    const fileName = `${Date.now()}-${crypto.randomUUID()}-${slugify(req.body.name || "imagem")}.${extension}`;
    const { error } = await client.storage.from("store-assets").upload(fileName, buffer, { contentType, upsert: false });
    if (error) throw new Error(error.message.includes("Bucket not found") ? "Execute primeiro supabase/admin-panel.sql para criar o espaço das imagens." : error.message);
    const { data } = client.storage.from("store-assets").getPublicUrl(fileName);
    res.status(201).json({ imageUrl: data.publicUrl });
  } catch (error) { res.status(503).json({ error: formatError(error) }); }
}));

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
    const storeProducts = new Map((await getStoreProducts()).map(product => [product.id, product]));
    const unavailable = lines.map(line => {
      const product = storeProducts.get(String(line.id));
      const quantity = Math.max(0, Math.min(30, Math.floor(Number(line.quantity))));
      return product && product.stock !== null && quantity > product.stock ? { product, quantity } : null;
    }).find(Boolean);
    if (unavailable) return res.status(409).json({ error: `Estoque insuficiente para ${unavailable.product.name}. Disponível: ${unavailable.product.stock}.` });
    const quoteProducts = lines.map(line => {
      const product = storeProducts.get(String(line.id));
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
    const storeProducts = new Map((await getStoreProducts()).map(product => [product.id, product]));
    const unavailable = lines.map(line => {
      const product = storeProducts.get(String(line.id));
      const quantity = Math.max(0, Math.min(30, Math.floor(Number(line.quantity))));
      return product && product.stock !== null && quantity > product.stock ? { product, quantity } : null;
    }).find(Boolean);
    if (unavailable) return res.status(409).json({ error: `Estoque insuficiente para ${unavailable.product.name}. Disponível: ${unavailable.product.stock}.` });
    const cartLines = lines.map(line => {
      const product = storeProducts.get(String(line.id));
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

app.get("/admin", (_req, res) => res.sendFile(path.join(here, "admin.html")));
app.get("/colecoes", (_req, res) => res.sendFile(path.join(here, "index.html")));
app.get("/colecao/:slug", (_req, res) => res.sendFile(path.join(here, "index.html")));
app.get("/catalogo", (_req, res) => res.sendFile(path.join(here, "index.html")));
app.get("/produto/:id", (req, res, next) => /^[a-z0-9][a-z0-9-]{1,79}$/i.test(req.params.id) ? res.sendFile(path.join(here, "index.html")) : next());
const publicFiles = new Map([["/", "index.html"], ["/index.html", "index.html"], ["/styles.css", "styles.css"], ["/app.js", "app.js"], ["/products.js", "products.js"], ["/integracoes.html", "integracoes.html"], ["/integracoes.js", "integracoes.js"], ["/admin.html", "admin.html"], ["/admin.js", "admin.js"], ["/admin.css", "admin.css"], ["/admin-extra.css", "admin-extra.css"], ["/favicon.png", "favicon.png"], ["/favicon-akari-20261205.png", "favicon-akari-20261205.png"], ["/favicon.svg", "favicon.svg"], ["/banner-reinado-delta.png", "banner-reinado-delta.png"], ["/akari-cards-logo.png", "akari-cards-logo.png"], ["/litwick-pixel.png", "litwick-pixel.png"], ["/lampent-pixel.png", "lampent-pixel.png"], ["/chandelure-pixel.png", "chandelure-pixel.png"], ["/pixel-grass-divider.svg", "pixel-grass-divider.svg"]]);
for (const [route, file] of publicFiles) app.get(route, (_req, res) => res.sendFile(path.join(here, file)));
if (!process.env.VERCEL) app.listen(port, () => console.log(`Loja disponível em http://localhost:${port}`));

// A Vercel usa o app exportado como função; localmente, o .bat inicia o listener acima.
export default app;
