import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import initSqlJs, { type Database } from "sql.js";
import { Router, type NextFunction, type Request, type Response } from "express";

const router = Router();
const scrypt = promisify(scryptCallback);
const SESSION_COOKIE = "bb_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const authAttempts = new Map<string, number[]>();
const require = createRequire(import.meta.url);
const sqlJsEntry = require.resolve("sql.js");
const dataDirectory = path.resolve(process.env.AUTH_DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../data"));
const databasePath = path.join(dataDirectory, "accounts.sqlite");
const paymentEncryptionKeyPath = path.join(dataDirectory, "payment-secret.key");
const designLibraryDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../backbenchers");
mkdirSync(dataDirectory, { recursive: true });

const SQL = await initSqlJs({ locateFile: () => path.join(path.dirname(sqlJsEntry), "sql-wasm.wasm") });
const database: Database = (() => {
  try {
    return new SQL.Database(readFileSync(databasePath));
  } catch {
    return new SQL.Database();
  }
})();
database.run(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS cart_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    config_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS saved_designs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    config_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    items_json TEXT NOT NULL,
    address_json TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    shipping INTEGER NOT NULL,
    total INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'full',
    payment_due INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    proof_data TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, created_at);
  CREATE TABLE IF NOT EXISTS bulk_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id),
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS store_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);
try { database.run("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'full'"); } catch { /* Existing database already has this column. */ }
try { database.run("ALTER TABLE orders ADD COLUMN payment_due INTEGER NOT NULL DEFAULT 0"); } catch { /* Existing database already has this column. */ }
try { database.run("ALTER TABLE orders ADD COLUMN razorpay_order_id TEXT"); } catch { /* Existing database already has this column. */ }
try { database.run("ALTER TABLE orders ADD COLUMN razorpay_payment_id TEXT"); } catch { /* Existing database already has this column. */ }
try { database.run("ALTER TABLE orders ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'manual'"); } catch { /* Existing database already has this column. */ }
database.run("UPDATE orders SET payment_due = total WHERE payment_due = 0");
const defaultSettings = {
  upiId: process.env.VITE_UPI_ID ?? "",
  payeeName: process.env.VITE_UPI_PAYEE ?? "GOMENA",
  paymentProvider: "manual",
  manualQrMode: "upi",
  manualQrImage: "",
  razorpayKeyId: "",
  fullPaymentEnabled: "true",
  bookingPaymentEnabled: "true",
  bookingAmount: "100",
  codEnabled: "false",
  deliveryThreshold: "500",
  deliveryCharge: "60",
  paymentInstructions: "Pay using the selected checkout option. Manual UPI payments require a screenshot for verification.",
  catalogProducts: JSON.stringify([
    { id: "regular-white", name: "Regular Fit Round Neck", type: "Round neck", fit: "Regular fit", neck: "Round neck", price: 220, color: "#ebe8df", colorName: "Cloud white", gsm: "180 GSM cotton", tag: "Best seller", description: "A clean everyday tee made for custom prints.", image: "/product-images/regular-fit-white.jpg" },
    { id: "regular-black", name: "Regular Fit Black Tee", type: "Round neck", fit: "Regular fit", neck: "Round neck", price: 220, color: "#202228", colorName: "Jet black", gsm: "180 GSM cotton", tag: "Everyday", image: "" },
    { id: "oversized-black", name: "Oversized Street Tee", type: "Round neck", fit: "Oversized", neck: "Round neck", price: 280, color: "#202228", colorName: "Washed black", gsm: "240 GSM heavyweight", tag: "Oversized", image: "/product-images/oversized-black.jpg" },
    { id: "oversized-red", name: "Oversized Statement Tee", type: "Round neck", fit: "Oversized", neck: "Round neck", price: 280, color: "#c83b2d", colorName: "Street red", gsm: "240 GSM heavyweight", tag: "New", image: "" },
    { id: "v-neck-cream", name: "V-Neck Essential", type: "Round neck", fit: "Regular fit", neck: "V neck", price: 240, color: "#d9c9ae", colorName: "Warm cream", gsm: "180 GSM cotton", tag: "V neck", image: "/product-images/v-neck-white.jpg" },
    { id: "polo-white", name: "Regular Fit Polo", type: "Polo collar", fit: "Regular fit", neck: "Polo collar", price: 320, color: "#ebe8df", colorName: "Cloud white", gsm: "220 GSM pique", tag: "Polo", image: "" },
    { id: "polo-navy", name: "Everyday Navy Polo", type: "Polo collar", fit: "Regular fit", neck: "Polo collar", price: 320, color: "#273b65", colorName: "Midnight navy", gsm: "220 GSM pique", tag: "Premium", image: "/product-images/polo-navy.jpg" },
    { id: "polo-green", name: "Campus Green Polo", type: "Polo collar", fit: "Regular fit", neck: "Polo collar", price: 320, color: "#38584a", colorName: "Forest green", gsm: "220 GSM pique", tag: "College pick", image: "" },
    { id: "hoodie-2-thread", name: "Hoodie Without Zipper · 2 Thread", type: "Hoodie", fit: "Regular fit", neck: "Hoodie", price: 500, color: "#ebe8df", colorName: "Cloud white", gsm: "2 thread fleece", tag: "2 Thread", image: "/product-images/hoodie-product-front.png" },
    { id: "hoodie-3-thread", name: "Hoodie Without Zipper · 3 Thread", type: "Hoodie", fit: "Regular fit", neck: "Hoodie", price: 600, color: "#ebe8df", colorName: "Cloud white", gsm: "3 thread fleece", tag: "3 Thread", image: "/product-images/hoodie-product-front.png" },
    { id: "hoodie-zip-2-thread", name: "Hoodie With Zipper · 2 Thread", type: "Hoodie", fit: "Regular fit", neck: "Hoodie", price: 549, color: "#f5f5f2", colorName: "White", gsm: "2 thread fleece", tag: "2 Thread", image: "/product-images/hoodie-zip-product-front.png" },
    { id: "hoodie-zip-3-thread", name: "Hoodie With Zipper · 3 Thread", type: "Hoodie", fit: "Regular fit", neck: "Hoodie", price: 649, color: "#f5f5f2", colorName: "White", gsm: "3 thread fleece", tag: "3 Thread", image: "/product-images/hoodie-zip-product-front.png" },
  ]),
  readyMadeCategories: JSON.stringify([
    { slug: "gangster", name: "Gangster", icon: "🔥", color: "#d7422e" },
    { slug: "gaming", name: "Gaming", icon: "🎮", color: "#5f6bd6" },
    { slug: "dark", name: "Dark", icon: "💀", color: "#252935" },
    { slug: "meme", name: "Meme", icon: "😂", color: "#e7b93d" },
    { slug: "couple", name: "Couple", icon: "❤️", color: "#de5571" },
    { slug: "music", name: "Music", icon: "🎵", color: "#7156a8" },
    { slug: "gym", name: "Gym", icon: "🏋️", color: "#bc5d30" },
    { slug: "biker", name: "Biker", icon: "🏍️", color: "#3e4952" },
    { slug: "coding", name: "Coding", icon: "🧑‍💻", color: "#3a8b72" },
    { slug: "cyberpunk", name: "Cyberpunk", icon: "☠️", color: "#35a4a0" },
    { slug: "india", name: "India", icon: "🇮🇳", color: "#e58b38" },
    { slug: "college", name: "College", icon: "🎓", color: "#4871b6" },
  ]),
  readyMadeDesigns: JSON.stringify([
    { id: "gangster-01", category: "gangster", name: "Gangster original", color: "#d7422e", accent: "#f5f1e9", mark: "🔥", description: "Bold street energy.", tags: "street, bold" },
    { id: "gaming-01", category: "gaming", name: "Gaming original", color: "#5f6bd6", accent: "#1f2430", mark: "🎮", description: "Made for the squad.", tags: "gaming, squad" },
    { id: "dark-01", category: "dark", name: "Dark original", color: "#252935", accent: "#f5f1e9", mark: "💀", description: "A darker statement.", tags: "dark, minimal" },
    { id: "meme-01", category: "meme", name: "Meme original", color: "#e7b93d", accent: "#1f2430", mark: "😂", description: "Wear the joke.", tags: "meme, fun" },
    { id: "couple-01", category: "couple", name: "Couple original", color: "#de5571", accent: "#f5f1e9", mark: "❤️", description: "Designed to match.", tags: "couple, love" },
    { id: "music-01", category: "music", name: "Music original", color: "#7156a8", accent: "#1f2430", mark: "🎵", description: "Your sound, your style.", tags: "music" },
    { id: "gym-01", category: "gym", name: "Gym original", color: "#bc5d30", accent: "#f5f1e9", mark: "🏋️", description: "Built for training days.", tags: "gym, fitness" },
    { id: "biker-01", category: "biker", name: "Biker original", color: "#3e4952", accent: "#1f2430", mark: "🏍️", description: "Ride your own line.", tags: "biker" },
    { id: "coding-01", category: "coding", name: "Coding original", color: "#3a8b72", accent: "#f5f1e9", mark: "🧑‍💻", description: "For builders and makers.", tags: "coding, developer" },
    { id: "cyberpunk-01", category: "cyberpunk", name: "Cyberpunk original", color: "#35a4a0", accent: "#1f2430", mark: "☠️", description: "Future-facing graphics.", tags: "cyberpunk" },
    { id: "india-01", category: "india", name: "India original", color: "#e58b38", accent: "#f5f1e9", mark: "🇮🇳", description: "A bright India-inspired design.", tags: "india" },
    { id: "college-01", category: "college", name: "College original", color: "#4871b6", accent: "#1f2430", mark: "🎓", description: "Made for campus memories.", tags: "college, campus" },
  ]),
};
for (const [key, value] of Object.entries(defaultSettings)) {
  if (!getRow("SELECT key FROM store_settings WHERE key = ?", [key])) run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)", [key, value, new Date().toISOString()]);
}
const hoodieCatalogMigrationKey = "catalogProductsHoodiesV1";
if (!getRow("SELECT key FROM store_settings WHERE key = ?", [hoodieCatalogMigrationKey])) {
  const savedCatalog = JSON.parse(setting("catalogProducts")) as { id: string }[];
  const defaultCatalog = JSON.parse(defaultSettings.catalogProducts) as { id: string }[];
  const missingHoodies = defaultCatalog.filter((product) => product.id.startsWith("hoodie-") && !savedCatalog.some((saved) => saved.id === product.id));
  if (missingHoodies.length) {
    run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", ["catalogProducts", JSON.stringify([...savedCatalog, ...missingHoodies]), new Date().toISOString()]);
  }
  run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)", [hoodieCatalogMigrationKey, "true", new Date().toISOString()]);
}
const zipperHoodieCatalogMigrationKey = "catalogProductsZipperHoodiesV1";
if (!getRow("SELECT key FROM store_settings WHERE key = ?", [zipperHoodieCatalogMigrationKey])) {
  const savedCatalog = JSON.parse(setting("catalogProducts")) as { id: string }[];
  const defaultCatalog = JSON.parse(defaultSettings.catalogProducts) as { id: string }[];
  const missingZipperHoodies = defaultCatalog.filter((product) => product.id.startsWith("hoodie-zip-") && !savedCatalog.some((saved) => saved.id === product.id));
  if (missingZipperHoodies.length) {
    run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", ["catalogProducts", JSON.stringify([...savedCatalog, ...missingZipperHoodies]), new Date().toISOString()]);
  }
  run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)", [zipperHoodieCatalogMigrationKey, "true", new Date().toISOString()]);
}
if (setting("payeeName") === "Backbenchers") {
  run("UPDATE store_settings SET value = ?, updated_at = ? WHERE key = ?", [defaultSettings.payeeName, new Date().toISOString(), "payeeName"]);
}

function persistDatabase() {
  const temporaryPath = `${databasePath}.tmp`;
  writeFileSync(temporaryPath, Buffer.from(database.export()));
  renameSync(temporaryPath, databasePath);
}
persistDatabase();

type PublicUser = { id: string; email: string; role: string; createdAt: string };
type UserRow = { id: string; email: string; password_hash: string; role: string; created_at: string };

function getRow<T extends object>(sql: string, values: unknown[] = []): T | undefined {
  const statement = database.prepare(sql);
  try {
    statement.bind(values as (string | number | null | Uint8Array)[]);
    return statement.step() ? statement.getAsObject() as T : undefined;
  } finally {
    statement.free();
  }
}

function allRows<T extends object>(sql: string, values: unknown[] = []): T[] {
  const statement = database.prepare(sql);
  try {
    statement.bind(values as (string | number | null | Uint8Array)[]);
    const result: T[] = [];
    while (statement.step()) result.push(statement.getAsObject() as T);
    return result;
  } finally {
    statement.free();
  }
}

function setting(key: string) {
  return getRow<{ value: string }>("SELECT value FROM store_settings WHERE key = ?", [key])?.value ?? defaultSettings[key as keyof typeof defaultSettings] ?? "";
}

function paymentEncryptionKey() {
  const configured = process.env.PAYMENT_SECRET_ENCRYPTION_KEY;
  if (configured) {
    if (configured.length < 32) throw new Error("PAYMENT_SECRET_ENCRYPTION_KEY must be at least 32 characters.");
    return createHash("sha256").update(configured).digest();
  }
  try {
    const key = readFileSync(paymentEncryptionKeyPath);
    if (key.length !== 32) throw new Error("The stored payment encryption key is invalid.");
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (process.env.NODE_ENV === "production") throw new Error("Set PAYMENT_SECRET_ENCRYPTION_KEY (32+ characters) before saving Razorpay credentials in production.");
    const key = randomBytes(32);
    writeFileSync(paymentEncryptionKeyPath, key, { flag: "wx", mode: 0o600 });
    return key;
  }
}

function encryptPaymentSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", paymentEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${encrypted.toString("base64url")}`;
}

function decryptPaymentSecret() {
  const stored = setting("razorpaySecret");
  if (!stored) return "";
  const [version, ivText, tagText, encryptedText] = stored.split(":");
  if (version !== "v1" || !ivText || !tagText || !encryptedText) throw new Error("Stored Razorpay credentials are invalid.");
  const decipher = createDecipheriv("aes-256-gcm", paymentEncryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, "base64url")), decipher.final()]).toString("utf8");
}

function publicPaymentSettings() {
  return {
    upiId: setting("upiId"),
    payeeName: setting("payeeName"),
    paymentProvider: setting("paymentProvider") === "razorpay" ? "razorpay" : "manual",
    manualQrMode: setting("manualQrMode") === "uploaded" ? "uploaded" : "upi",
    manualQrImage: setting("manualQrImage"),
    razorpayKeyId: setting("razorpayKeyId"),
    razorpayConfigured: Boolean(setting("razorpayKeyId") && setting("razorpaySecret")),
    fullPaymentEnabled: setting("fullPaymentEnabled") === "true",
    bookingPaymentEnabled: setting("bookingPaymentEnabled") === "true",
    bookingAmount: Number(setting("bookingAmount")) || 100,
    codEnabled: setting("codEnabled") === "true",
    deliveryThreshold: Number(setting("deliveryThreshold")) || 500,
    deliveryCharge: Number(setting("deliveryCharge")) || 60,
    paymentInstructions: setting("paymentInstructions"),
  };
}

async function razorpayRequest(endpoint: string, keyId: string, secret: string, body?: Record<string, unknown>) {
  const response = await fetch(`https://api.razorpay.com/v1${endpoint}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let payload: Record<string, unknown>;
  try { payload = await response.json() as Record<string, unknown>; }
  catch { throw new Error("Razorpay returned an unreadable response."); }
  if (!response.ok) {
    const error = payload.error as { description?: unknown } | undefined;
    throw new Error(typeof error?.description === "string" ? error.description : `Razorpay request failed with status ${response.status}.`);
  }
  return payload;
}

function run(sql: string, values: unknown[] = []) {
  database.run(sql, values as (string | number | null | Uint8Array)[]);
  persistDatabase();
}

function publicUser(user: UserRow): PublicUser {
  return { id: user.id, email: user.email, role: user.role, createdAt: user.created_at };
}

function cookieToken(request: Request) {
  const cookie = request.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1)) : undefined;
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function setSessionCookie(response: Response, token: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
}

function createSession(user: UserRow, response: Response) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date().toISOString();
  run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)", [tokenHash(token), user.id, new Date(Date.now() + SESSION_TTL_MS).toISOString(), now]);
  setSessionCookie(response, token);
  return publicUser(user);
}

function currentUser(request: Request) {
  const token = cookieToken(request);
  if (!token) return undefined;
  const user = getRow<UserRow>(
    "SELECT users.id, users.email, users.password_hash, users.role, users.created_at FROM sessions JOIN users ON sessions.user_id = users.id WHERE sessions.id = ? AND sessions.expires_at > ?",
    [tokenHash(token), new Date().toISOString()],
  );
  return user;
}

type CatalogProduct = {
  id: string;
  name: string;
  type: string;
  fit: string;
  neck: string;
  price: number;
  color: string;
  colorName: string;
  gsm: string;
  tag: string;
  description: string;
  image: string;
};
function catalogProducts(): CatalogProduct[] {
  try {
    const parsed = JSON.parse(setting("catalogProducts")) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((value) => {
      const product = value as CatalogProduct;
      const neckText = String(product.neck ?? "").toLowerCase().replace(/[^a-z]/g, "");
      const typeText = String(product.type ?? "").toLowerCase().replace(/[^a-z]/g, "");
      const isHoodie = ["hoodie", "hoodiewithoutzipper"].includes(neckText) || ["hoodie", "hoodiewithoutzipper"].includes(typeText);
      const neck = isHoodie ? "Hoodie" : neckText === "vneck" || neckText === "vnecck" || typeText === "vneck" ? "V neck" : neckText === "polocollar" || typeText === "polocollar" ? "Polo collar" : "Round neck";
      return { ...product, type: isHoodie ? "Hoodie" : neck, neck, fit: String(product.fit ?? "").toLowerCase().includes("oversized") ? "Oversized" : "Regular fit", description: product.description ?? "" };
    });
  } catch {
    return [];
  }
}
function validCatalogImage(value: string) {
  if (!value) return true;
  if (/^\/[^\s]{1,500}$/.test(value) || /^https:\/\//.test(value)) return true;
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length > 5_600_000) return false;
  return Buffer.from(value.split(",")[1] ?? "", "base64").byteLength <= 4 * 1024 * 1024;
}
function readyMadeData() {
  try {
    const categories = JSON.parse(setting("readyMadeCategories")) as unknown[];
    const designs = JSON.parse(setting("readyMadeDesigns")) as unknown[];
    return { categories: Array.isArray(categories) ? categories : [], designs: Array.isArray(designs) ? designs : [] };
  } catch {
    return { categories: [], designs: [] };
  }
}
const allowedSizes = new Set(["XS", "S", "M", "L", "XL", "2XL"]);
type DesignConfig = {
  productId: string;
  color: string;
  placement: "none" | "front" | "back" | "both" | "sides" | "all" | "custom";
  printSides: ("front" | "back" | "left" | "right")[];
  elow: "none" | "one" | "two";
  frontText: string;
  backText: string;
  leftText: string;
  rightText: string;
  size: string;
  quantity: number;
  artwork: string | null;
  backArtwork: string | null;
  leftArtwork: string | null;
  rightArtwork: string | null;
  frontDocument: string | null;
  backDocument: string | null;
  leftDocument: string | null;
  rightDocument: string | null;
};

function normalizedArtwork(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 28_000_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return undefined;
  const encoded = value.split(",")[1] ?? "";
  if (Buffer.from(encoded, "base64").byteLength > 20 * 1024 * 1024) return undefined;
  const actualType = encoded.startsWith("iVBORw0KGgo") ? "png" : encoded.startsWith("/9j/") ? "jpeg" : encoded.startsWith("UklGR") ? "webp" : "unknown";
  return actualType === value.match(/^data:image\/(png|jpeg|webp);base64,/)?.[1] ? value : undefined;
}

function normalizedDocument(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 32_000_000) return undefined;
  try {
    const document = JSON.parse(value) as { objects?: unknown[] };
    return Array.isArray(document.objects) && document.objects.length <= 120 ? value : undefined;
  } catch {
    return undefined;
  }
}

function normalizedConfig(value: unknown): DesignConfig | undefined {
  if (!value || typeof value !== "object") return undefined;
  const config = value as Record<string, unknown>;
  const product = catalogProducts().find((item) => item.id === config.productId);
  if (!product || !Number.isInteger(product.price) || product.price < 1) return undefined;
  const productId = String(config.productId);
  if (typeof config.color !== "string" || !/^#[0-9a-f]{6}$/i.test(config.color)) return undefined;
  if (!(config.placement === "none" || config.placement === "front" || config.placement === "back" || config.placement === "both" || config.placement === "sides" || config.placement === "all" || config.placement === "custom")) return undefined;
  if (!(config.elow === "none" || config.elow === "one" || config.elow === "two")) return undefined;
  if (typeof config.size !== "string" || !allowedSizes.has(config.size)) return undefined;
  if (typeof config.quantity !== "number" || !Number.isInteger(config.quantity) || config.quantity < 1 || config.quantity > 9) return undefined;
  const frontText = typeof config.frontText === "string" ? config.frontText.trim().slice(0, 24) : "";
  const backText = typeof config.backText === "string" ? config.backText.trim().slice(0, 24) : "";
  const leftText = typeof config.leftText === "string" ? config.leftText.trim().slice(0, 24) : "";
  const rightText = typeof config.rightText === "string" ? config.rightText.trim().slice(0, 24) : "";
  const artwork = normalizedArtwork(config.artwork);
  const backArtwork = normalizedArtwork(config.backArtwork);
  const leftArtwork = normalizedArtwork(config.leftArtwork);
  const rightArtwork = normalizedArtwork(config.rightArtwork);
  const frontDocument = normalizedDocument(config.frontDocument);
  const backDocument = normalizedDocument(config.backDocument);
  const leftDocument = normalizedDocument(config.leftDocument);
  const rightDocument = normalizedDocument(config.rightDocument);
  if ([artwork, backArtwork, leftArtwork, rightArtwork].includes(undefined) || [frontDocument, backDocument, leftDocument, rightDocument].includes(undefined)) return undefined;
  const validSides = ["front", "back", "left", "right"] as const;
  const legacySides: (typeof validSides)[number][] = config.placement === "front" ? ["front"] : config.placement === "back" ? ["back"] : config.placement === "both" ? ["front", "back"] : config.placement === "sides" ? ["left", "right"] : config.placement === "all" ? [...validSides] : [];
  const printSides = Array.isArray(config.printSides)
    ? [...new Set(config.printSides.filter((side): side is (typeof validSides)[number] => validSides.includes(side as (typeof validSides)[number])))]
    : legacySides;
  if (Array.isArray(config.printSides) && (printSides.length !== config.printSides.length || printSides.length > 4)) return undefined;
  const sideContent: Record<(typeof validSides)[number], boolean> = {
    front: Boolean(artwork || frontText), back: Boolean(backArtwork || backText),
    left: Boolean(leftArtwork || leftText), right: Boolean(rightArtwork || rightText),
  };
  if (validSides.some((side) => sideContent[side] && !printSides.includes(side))) return undefined;
  return { productId, color: String(config.color), placement: config.placement, printSides, elow: config.elow, frontText, backText, leftText, rightText, size: String(config.size), quantity: config.quantity, artwork: artwork ?? null, backArtwork: backArtwork ?? null, leftArtwork: leftArtwork ?? null, rightArtwork: rightArtwork ?? null, frontDocument: frontDocument ?? null, backDocument: backDocument ?? null, leftDocument: leftDocument ?? null, rightDocument: rightDocument ?? null };
}

function quoteLine(config: DesignConfig) {
  const product = catalogProducts().find((item) => item.id === config.productId);
  if (!product) throw new Error("Catalog product is unavailable.");
  const sides = config.printSides ?? (config.placement === "front" ? ["front"] : config.placement === "back" ? ["back"] : config.placement === "both" ? ["front", "back"] : config.placement === "sides" ? ["left", "right"] : config.placement === "all" ? ["front", "back", "left", "right"] : []);
  const frontBackOnly = sides.length === 2 && sides.includes("front") && sides.includes("back");
  const allSides = sides.length === 4;
  const print = product.type === "Hoodie"
    ? sides.reduce((total, side) => total + (side === "left" || side === "right" ? 40 : 70), 0)
    : allSides ? 300 : frontBackOnly ? 200 : sides.reduce((total, side) => total + (side === "left" || side === "right" ? 50 : 120), 0);
  const elow = { none: 0, one: 50, two: 50 }[config.elow];
  const text = [config.frontText, config.backText, config.leftText, config.rightText].filter(Boolean).length * 20;
  const unitPrice = product.price + print + elow + text;
  return { config, unitPrice, lineTotal: unitPrice * config.quantity };
}

function signedIn(request: Request, response: Response) {
  const user = currentUser(request);
  if (!user) {
    response.status(401).json({ error: "Please sign in to continue." });
    return undefined;
  }
  return user;
}

function adminOnly(request: Request, response: Response) {
  const user = signedIn(request, response);
  if (user && user.role !== "admin") {
    response.status(403).json({ error: "Administrator access required." });
    return undefined;
  }
  return user;
}

function limitAuthAttempts(request: Request, response: Response, next: NextFunction) {
  const key = request.ip ?? "unknown";
  const cutoff = Date.now() - AUTH_WINDOW_MS;
  const recentAttempts = (authAttempts.get(key) ?? []).filter((timestamp) => timestamp > cutoff);
  if (recentAttempts.length >= 10) {
    response.setHeader("Retry-After", "900");
    response.status(429).json({ error: "Too many sign-in attempts. Please wait 15 minutes and try again." });
    return;
  }
  recentAttempts.push(Date.now());
  authAttempts.set(key, recentAttempts);
  next();
}

function orderRecord(row: Record<string, unknown>) {
  const storedItems = JSON.parse(String(row.items_json)) as ReturnType<typeof quoteLine>[];
  return {
    id: row.id,
    orderNumber: row.order_number,
    userId: row.user_id,
    items: storedItems.map((item) => ({ ...item, config: { ...item.config, hasArtwork: Boolean(item.config.artwork), hasBackArtwork: Boolean(item.config.backArtwork), hasLeftArtwork: Boolean(item.config.leftArtwork), hasRightArtwork: Boolean(item.config.rightArtwork), artwork: null, backArtwork: null, leftArtwork: null, rightArtwork: null, frontDocument: null, backDocument: null, leftDocument: null, rightDocument: null } })),
    address: JSON.parse(String(row.address_json)) as Record<string, string>,
    subtotal: row.subtotal,
    shipping: row.shipping,
    total: row.total,
    paymentMethod: row.payment_method ?? "full",
    paymentProvider: row.payment_provider ?? "manual",
    paymentDue: row.payment_due ?? row.total,
    status: row.status,
    paymentStatus: row.payment_status,
    hasProof: Boolean(row.proof_data),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sendOrderArtwork(response: Response, itemsJson: string, itemIndexValue: string, sideValue: string, download = false) {
  const sideKeys = { front: "artwork", back: "backArtwork", left: "leftArtwork", right: "rightArtwork" } as const;
  const side = sideKeys[sideValue as keyof typeof sideKeys];
  const itemIndex = Number(itemIndexValue);
  const items = JSON.parse(itemsJson) as ReturnType<typeof quoteLine>[];
  const dataUrl = side && Number.isSafeInteger(itemIndex) && itemIndex >= 0 ? items[itemIndex]?.config[side] : null;
  const match = dataUrl?.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!match) {
    response.status(404).json({ error: "Print artwork not found." });
    return;
  }
  response.setHeader("Content-Type", match[1]);
  if (download) {
    const extension = match[1] === "image/jpeg" ? "jpg" : match[1].slice("image/".length);
    response.setHeader("Content-Disposition", `attachment; filename="order-artwork-${side}.${extension}"`);
  }
  response.setHeader("Cache-Control", "private, no-store");
  response.send(Buffer.from(match[2], "base64"));
}

function validEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

async function passwordMatches(password: string, stored: string) {
  const [algorithm, salt, expectedHex] = stored.split(":");
  if (algorithm !== "scrypt" || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = (await scrypt(password, salt, expected.length)) as Buffer;
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function createUser(email: string, password: string, role = "customer"): Promise<UserRow> {
  const user: UserRow = { id: randomUUID(), email, password_hash: await passwordHash(password), role, created_at: new Date().toISOString() };
  run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)", [user.id, user.email, user.password_hash, user.role, user.created_at]);
  return user;
}

router.get("/design-library", (_request, response) => {
  try {
    const designs = readdirSync(designLibraryDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name))
      .map((entry) => ({
        name: entry.name,
        imageUrl: `/api/design-library/${encodeURIComponent(entry.name)}`,
        thumbnailUrl: `/backbenchers-thumbnails/${encodeURIComponent(entry.name)}.png`,
      }));
    response.json({ designs });
  } catch {
    response.status(500).json({ error: "The design library is unavailable." });
  }
});

router.get("/design-library/:asset", (request, response) => {
  const asset = request.params.asset;
  if (asset !== path.basename(asset) || !/\.(png|jpe?g|webp)$/i.test(asset)) {
    response.status(404).json({ error: "Design not found." });
    return;
  }
  response.setHeader("Cache-Control", "public, max-age=3600");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.sendFile(asset, { root: designLibraryDirectory, dotfiles: "deny" }, (error) => {
    if (error && !response.headersSent) {
      const statusCode = "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
      response.status(statusCode === 404 ? 404 : 500).json({ error: statusCode === 404 ? "Design not found." : "The design could not be loaded." });
    }
  });
});

router.post("/auth/signup", limitAuthAttempts, async (request, response) => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = request.body?.password;
  if (!validEmail(email) || typeof password !== "string" || password.length < 8 || password.length > 128) {
    response.status(400).json({ error: "Enter a valid email and a password between 8 and 128 characters." });
    return;
  }
  if (getRow("SELECT id FROM users WHERE email = ?", [email])) {
    response.status(409).json({ error: "An account with this email already exists. Please log in." });
    return;
  }
  const user = await createUser(email, password);
  response.status(201).json({ user: createSession(user, response) });
});

router.post("/auth/login", limitAuthAttempts, async (request, response) => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = request.body?.password;
  if (!validEmail(email) || typeof password !== "string") {
    response.status(400).json({ error: "Enter your email and password." });
    return;
  }
  const user = getRow<UserRow>("SELECT * FROM users WHERE email = ?", [email]);
  if (!user || !(await passwordMatches(password, user.password_hash))) {
    response.status(401).json({ error: "Email or password is incorrect." });
    return;
  }
  response.json({ user: createSession(user, response) });
});

router.get("/auth/me", (request, response) => {
  const user = currentUser(request);
  response.json({ user: user ? publicUser(user) : null });
});

router.post("/auth/logout", (request, response) => {
  const token = cookieToken(request);
  if (token) run("DELETE FROM sessions WHERE id = ?", [tokenHash(token)]);
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  response.json({ ok: true });
});

router.post("/admin/bootstrap", async (request, response) => {
  if (process.env.NODE_ENV === "production" && process.env.ADMIN_BOOTSTRAP_ENABLED !== "true") {
    response.status(404).json({ error: "Not found." });
    return;
  }
  const configuredToken = process.env.ADMIN_BOOTSTRAP_TOKEN;
  const suppliedToken = request.get("x-admin-bootstrap-token") ?? "";
  const expectedToken = configuredToken ? Buffer.from(configuredToken) : Buffer.alloc(0);
  const providedToken = Buffer.from(suppliedToken);
  if (!configuredToken || providedToken.length !== expectedToken.length || !timingSafeEqual(providedToken, expectedToken)) {
    response.status(404).json({ error: "Not found." });
    return;
  }
  limitAuthAttempts(request, response, () => undefined);
  if (response.headersSent) return;
  if (getRow("SELECT id FROM users WHERE role = 'admin'")) {
    response.status(409).json({ error: "An administrator is already configured." });
    return;
  }
  database.run("BEGIN IMMEDIATE");
  if (getRow("SELECT id FROM users WHERE role = 'admin'")) {
    database.run("ROLLBACK");
    response.status(409).json({ error: "An administrator is already configured." });
    return;
  }
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = request.body?.password;
  if (!validEmail(email) || typeof password !== "string" || password.length < 16 || password.length > 128) {
    database.run("ROLLBACK");
    response.status(400).json({ error: "Enter a valid email and an administrator password of 16–128 characters." });
    return;
  }
  if (getRow("SELECT id FROM users WHERE email = ?", [email])) {
    database.run("ROLLBACK");
    response.status(409).json({ error: "This email is already registered. Use an unused email for initial setup." });
    return;
  }
  try {
    const user: UserRow = { id: randomUUID(), email, password_hash: await passwordHash(password), role: "admin", created_at: new Date().toISOString() };
    database.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)", [user.id, user.email, user.password_hash, user.role, user.created_at]);
    database.run("COMMIT");
    persistDatabase();
    response.status(201).json({ user: createSession(user, response) });
  } catch (error) {
    database.run("ROLLBACK");
    throw error;
  }
});

router.get("/admin/overview", (request, response) => {
  const user = currentUser(request);
  if (!user) {
    response.status(401).json({ error: "Sign in required." });
    return;
  }
  if (user.role !== "admin") {
    response.status(403).json({ error: "Administrator access required." });
    return;
  }
  const orders = allRows<{ status: string; total: number; payment_status: string }>("SELECT status, total, payment_status FROM orders");
  response.json({
    user: publicUser(user),
    message: "Admin access verified.",
    metrics: {
      orders: orders.length,
      paymentReviews: orders.filter((order) => order.status === "payment_review").length,
      processing: orders.filter((order) => order.status === "processing").length,
      delivered: orders.filter((order) => order.status === "delivered").length,
      verifiedRevenue: orders.filter((order) => order.payment_status === "verified").reduce((sum, order) => sum + Number(order.total), 0),
    },
  });
});

router.get("/payment/settings", (_request, response) => {
  response.json({ settings: publicPaymentSettings() });
});

router.get("/catalog", (_request, response) => {
  response.json({ products: catalogProducts() });
});

router.get("/admin/catalog", (request, response) => {
  if (!adminOnly(request, response)) return;
  response.json({ products: catalogProducts() });
});

router.patch("/admin/catalog", (request, response) => {
  if (!adminOnly(request, response)) return;
  const products = request.body?.products;
  if (!Array.isArray(products) || products.length < 1 || products.length > 100) {
    response.status(400).json({ error: "Catalog must contain between 1 and 100 products." });
    return;
  }
  const normalized = products.map((product: unknown) => {
    const item = product as Record<string, unknown>;
    const text = (key: string, limit: number) => typeof item[key] === "string" ? item[key].trim().slice(0, limit) : "";
    return {
      id: text("id", 80),
      name: text("name", 120),
      type: text("type", 40),
      fit: text("fit", 40),
      neck: text("neck", 40),
      price: typeof item.price === "number" ? item.price : Number.NaN,
      color: text("color", 7),
      colorName: text("colorName", 60),
      gsm: text("gsm", 60),
      tag: text("tag", 60),
      description: text("description", 500),
      image: text("image", 500),
    };
  });
  if (normalized.some((product) => !product.id || !product.name || !Number.isInteger(product.price) || Number(product.price) < 1 || Number(product.price) > 100000 || !/^#[0-9a-f]{6}$/i.test(product.color) || !validCatalogImage(product.image))) {
    response.status(400).json({ error: "Each product needs a valid id, name, hex color, whole-number price and supported image." });
    return;
  }
  const ids = normalized.map((product) => product.id);
  if (new Set(ids).size !== ids.length) {
    response.status(400).json({ error: "Product IDs must be unique." });
    return;
  }
  run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", ["catalogProducts", JSON.stringify(normalized), new Date().toISOString()]);
  response.json({ products: catalogProducts() });
});

router.get("/ready-made", (_request, response) => {
  response.json(readyMadeData());
});

router.get("/admin/ready-made", (request, response) => {
  if (!adminOnly(request, response)) return;
  response.json(readyMadeData());
});

router.patch("/admin/ready-made", (request, response) => {
  if (!adminOnly(request, response)) return;
  const categories = request.body?.categories;
  const designs = request.body?.designs;
  if (!Array.isArray(categories) || !Array.isArray(designs) || categories.length < 1 || categories.length > 100 || designs.length > 500) {
    response.status(400).json({ error: "Add at least one category and use no more than 100 categories or 500 designs." });
    return;
  }
  const text = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
  const normalizedCategories = categories.map((value: unknown) => {
    const item = value as Record<string, unknown>;
    return { slug: text(item.slug, 80).toLowerCase().replace(/[^a-z0-9-]/g, "-"), name: text(item.name, 80), icon: text(item.icon, 8), color: text(item.color, 7) };
  });
  const normalizedDesigns = designs.map((value: unknown) => {
    const item = value as Record<string, unknown>;
    return { id: text(item.id, 100), category: text(item.category, 80), name: text(item.name, 120), color: text(item.color, 7), accent: text(item.accent, 7), mark: text(item.mark, 8), description: text(item.description, 500), tags: text(item.tags, 200), image: text(item.image, 500) };
  });
  const categorySlugs = normalizedCategories.map((item) => item.slug);
  if (new Set(categorySlugs).size !== categorySlugs.length || normalizedCategories.some((item) => !item.slug || !item.name || !/^#[0-9a-f]{6}$/i.test(item.color))) {
    response.status(400).json({ error: "Categories need unique slugs, names and valid hex colors." });
    return;
  }
  if (new Set(normalizedDesigns.map((item) => item.id)).size !== normalizedDesigns.length || normalizedDesigns.some((item) => !item.id || !item.name || !categorySlugs.includes(item.category) || !/^#[0-9a-f]{6}$/i.test(item.color) || !/^#[0-9a-f]{6}$/i.test(item.accent) || !validCatalogImage(item.image))) {
    response.status(400).json({ error: "Designs need unique IDs, valid category, colors and supported image URLs." });
    return;
  }
  const now = new Date().toISOString();
  for (const [key, value] of [["readyMadeCategories", JSON.stringify(normalizedCategories)], ["readyMadeDesigns", JSON.stringify(normalizedDesigns)]]) {
    run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [key, value, now]);
  }
  response.json(readyMadeData());
});

router.get("/admin/settings/payment", (request, response) => {
  if (!adminOnly(request, response)) return;
  response.json({ settings: publicPaymentSettings() });
});

router.patch("/admin/settings/payment", (request, response) => {
  if (!adminOnly(request, response)) return;
  const body = request.body ?? {};
  if (body.paymentProvider !== undefined && body.paymentProvider !== "manual" && body.paymentProvider !== "razorpay") {
    response.status(400).json({ error: "Select either manual UPI or Razorpay as the active payment provider." });
    return;
  }
  if (body.manualQrMode !== undefined && body.manualQrMode !== "upi" && body.manualQrMode !== "uploaded") {
    response.status(400).json({ error: "Select either a generated UPI QR or an uploaded QR image." });
    return;
  }
  const paymentProvider = body.paymentProvider === "manual" || body.paymentProvider === "razorpay" ? body.paymentProvider : setting("paymentProvider");
  const manualQrMode = body.manualQrMode === "upi" || body.manualQrMode === "uploaded" ? body.manualQrMode : setting("manualQrMode");
  const manualQrImage = typeof body.manualQrImage === "string" ? body.manualQrImage : setting("manualQrImage");
  const razorpayKeyId = typeof body.razorpayKeyId === "string" ? body.razorpayKeyId.trim().slice(0, 100) : setting("razorpayKeyId");
  const razorpaySecret = typeof body.razorpaySecret === "string" ? body.razorpaySecret.trim() : "";
  if (razorpayKeyId && !/^rzp_(test|live)_[A-Za-z0-9]{10,}$/.test(razorpayKeyId)) {
    response.status(400).json({ error: "Enter a valid Razorpay key ID (test or live)." });
    return;
  }
  if (razorpaySecret && (razorpaySecret.length < 10 || razorpaySecret.length > 200)) {
    response.status(400).json({ error: "The Razorpay key secret must be between 10 and 200 characters." });
    return;
  }
  if (manualQrImage && (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(manualQrImage) || Buffer.from(manualQrImage.split(",")[1] ?? "", "base64").byteLength > 4 * 1024 * 1024)) {
    response.status(400).json({ error: "Upload a PNG, JPG or WebP payment QR under 4 MB." });
    return;
  }
  if (manualQrMode === "uploaded" && !manualQrImage) {
    response.status(400).json({ error: "Upload a payment QR image or select the generated UPI QR option." });
    return;
  }
  if (paymentProvider === "razorpay" && (!razorpayKeyId || (!razorpaySecret && !setting("razorpaySecret")))) {
    response.status(400).json({ error: "Add both Razorpay keys before enabling Razorpay checkout." });
    return;
  }
  const next = {
    paymentProvider,
    manualQrMode,
    manualQrImage,
    razorpayKeyId,
    upiId: typeof body.upiId === "string" ? body.upiId.trim().slice(0, 120) : setting("upiId"),
    payeeName: typeof body.payeeName === "string" ? body.payeeName.trim().slice(0, 120) : setting("payeeName"),
    fullPaymentEnabled: body.fullPaymentEnabled === true ? "true" : body.fullPaymentEnabled === false ? "false" : setting("fullPaymentEnabled"),
    bookingPaymentEnabled: body.bookingPaymentEnabled === true ? "true" : body.bookingPaymentEnabled === false ? "false" : setting("bookingPaymentEnabled"),
    bookingAmount: Number.isInteger(body.bookingAmount) && body.bookingAmount > 0 && body.bookingAmount <= 100000 ? String(body.bookingAmount) : setting("bookingAmount"),
    codEnabled: "false",
    deliveryThreshold: Number.isInteger(body.deliveryThreshold) && body.deliveryThreshold >= 0 && body.deliveryThreshold <= 100000 ? String(body.deliveryThreshold) : setting("deliveryThreshold"),
    deliveryCharge: Number.isInteger(body.deliveryCharge) && body.deliveryCharge >= 0 && body.deliveryCharge <= 100000 ? String(body.deliveryCharge) : setting("deliveryCharge"),
    paymentInstructions: typeof body.paymentInstructions === "string" ? body.paymentInstructions.trim().slice(0, 1000) : setting("paymentInstructions"),
  };
  if (next.upiId && !/^[\w.-]+@[\w.-]+$/.test(next.upiId)) {
    response.status(400).json({ error: "Enter a valid UPI ID or leave it blank." });
    return;
  }
  let encryptedRazorpaySecret: string | undefined;
  if (razorpaySecret) {
    try {
      encryptedRazorpaySecret = encryptPaymentSecret(razorpaySecret);
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : "Razorpay credentials cannot be secured." });
      return;
    }
  }
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(next)) run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [key, value, now]);
  if (encryptedRazorpaySecret) run("INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", ["razorpaySecret", encryptedRazorpaySecret, now]);
  response.json({ settings: publicPaymentSettings() });
});

router.get("/cart", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const items = allRows<{ id: string; config_json: string }>("SELECT id, config_json FROM cart_items WHERE user_id = ? ORDER BY created_at", [user.id]);
  response.json({ items: items.map((item) => ({ id: item.id, ...quoteLine(JSON.parse(item.config_json) as DesignConfig) })) });
});

router.post("/cart", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const config = normalizedConfig(request.body?.config);
  if (!config) {
    response.status(400).json({ error: "This design is incomplete or invalid. Please check product, size and artwork." });
    return;
  }
  const id = randomUUID();
  run("INSERT INTO cart_items (id, user_id, config_json, created_at) VALUES (?, ?, ?, ?)", [id, user.id, JSON.stringify(config), new Date().toISOString()]);
  response.status(201).json({ item: { id, ...quoteLine(config) } });
});

router.delete("/cart", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  run("DELETE FROM cart_items WHERE user_id = ?", [user.id]);
  response.json({ ok: true });
});

router.delete("/cart/:itemId", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  run("DELETE FROM cart_items WHERE id = ? AND user_id = ?", [request.params.itemId, user.id]);
  response.json({ ok: true });
});

router.get("/designs", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const designs = allRows<{ id: string; title: string; config_json: string; created_at: string }>("SELECT id, title, config_json, created_at FROM saved_designs WHERE user_id = ? ORDER BY created_at DESC", [user.id]);
  response.json({ designs: designs.map((design) => ({ id: design.id, title: design.title, config: JSON.parse(design.config_json), createdAt: design.created_at })) });
});

router.post("/designs", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const config = normalizedConfig(request.body?.config);
  const title = typeof request.body?.title === "string" ? request.body.title.trim().slice(0, 80) : "";
  if (!config || !title) {
    response.status(400).json({ error: "A valid design and title are required." });
    return;
  }
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  run("INSERT INTO saved_designs (id, user_id, title, config_json, created_at) VALUES (?, ?, ?, ?, ?)", [id, user.id, title, JSON.stringify(config), createdAt]);
  response.status(201).json({ design: { id, title, config, createdAt } });
});

router.delete("/designs/:designId", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  run("DELETE FROM saved_designs WHERE id = ? AND user_id = ?", [request.params.designId, user.id]);
  response.json({ ok: true });
});

router.post("/orders", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const paymentProvider = setting("paymentProvider") === "razorpay" ? "razorpay" : "manual";
  if (paymentProvider === "razorpay" && (!setting("razorpayKeyId") || !setting("razorpaySecret"))) {
    response.status(503).json({ error: "Razorpay checkout is not fully configured. Contact the store administrator." });
    return;
  }
  if (paymentProvider === "manual" && (setting("manualQrMode") === "uploaded" ? !setting("manualQrImage") : !/^[\w.-]+@[\w.-]+$/.test(setting("upiId")))) {
    response.status(503).json({ error: "Manual payment is not fully configured. Contact the store administrator." });
    return;
  }
  const address = request.body?.address;
  const paymentMethod = request.body?.paymentMethod;
  if ((paymentMethod !== "full" && paymentMethod !== "booking") || (paymentMethod === "full" && setting("fullPaymentEnabled") !== "true") || (paymentMethod === "booking" && setting("bookingPaymentEnabled") !== "true")) {
    response.status(400).json({ error: "Choose full payment or the 50% advance option." });
    return;
  }
  const required = ["name", "phone", "line1", "city", "state", "pincode"];
  if (!address || typeof address !== "object" || required.some((key) => typeof address[key] !== "string" || !address[key].trim() || address[key].length > 160) || !/^[6-9]\d{9}$/.test(address.phone) || !/^\d{6}$/.test(address.pincode)) {
    response.status(400).json({ error: "Enter a complete Indian delivery address, valid 10-digit mobile number and 6-digit PIN code." });
    return;
  }
  const cart = allRows<{ id: string; config_json: string }>("SELECT id, config_json FROM cart_items WHERE user_id = ? ORDER BY created_at", [user.id]);
  if (!cart.length) {
    response.status(400).json({ error: "Your bag is empty." });
    return;
  }
  let items: ReturnType<typeof quoteLine>[];
  try {
    items = cart.map((item) => {
      const config = normalizedConfig(JSON.parse(item.config_json));
      if (!config) throw new Error("Invalid saved cart item");
      return quoteLine(config);
    });
  } catch {
    response.status(400).json({ error: "A bag item is no longer valid. Remove it and add the design again." });
    return;
  }
  const subtotal = items.reduce((total, item) => total + item.lineTotal, 0);
  const shipping = subtotal > Number(setting("deliveryThreshold")) ? 0 : Number(setting("deliveryCharge"));
  const total = subtotal + shipping;
  const paymentDue = paymentMethod === "booking" ? Math.ceil(total / 2) : total;
  const id = randomUUID();
  const orderNumber = `GM-${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${id.slice(0, 5).toUpperCase()}`;
  const now = new Date().toISOString();
  const orderItems = items.map((item) => ({ ...item, config: { ...item.config, frontDocument: null, backDocument: null, leftDocument: null, rightDocument: null } }));
  const safeAddress = Object.fromEntries(required.map((key) => [key, String(address[key]).trim()]));
  run("INSERT INTO orders (id, order_number, user_id, items_json, address_json, subtotal, shipping, total, payment_method, payment_due, payment_provider, status, payment_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, orderNumber, user.id, JSON.stringify(orderItems), JSON.stringify(safeAddress), subtotal, shipping, total, paymentMethod, paymentDue, paymentProvider, "awaiting_payment", "unverified", now, now]);
  run("DELETE FROM cart_items WHERE user_id = ?", [user.id]);
  response.status(201).json({ order: { id, orderNumber, items: orderItems.map((item) => ({ ...item, config: { ...item.config, hasArtwork: Boolean(item.config.artwork), hasBackArtwork: Boolean(item.config.backArtwork), hasLeftArtwork: Boolean(item.config.leftArtwork), hasRightArtwork: Boolean(item.config.rightArtwork), artwork: null, backArtwork: null, leftArtwork: null, rightArtwork: null } })), address: safeAddress, subtotal, shipping, total, paymentMethod, paymentProvider, paymentDue, status: "awaiting_payment", paymentStatus: "unverified", hasProof: false, createdAt: now } });
});

router.post("/orders/:orderId/razorpay", async (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const order = getRow<{ id: string; user_id: string; order_number: string; payment_due: number; status: string; payment_provider: string; razorpay_order_id: string | null }>(
    "SELECT id, user_id, order_number, payment_due, status, payment_provider, razorpay_order_id FROM orders WHERE id = ? AND user_id = ?",
    [request.params.orderId, user.id],
  );
  if (!order) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  if (order.payment_provider !== "razorpay" || order.status !== "awaiting_payment") {
    response.status(409).json({ error: "This order is not awaiting Razorpay payment." });
    return;
  }
  const keyId = setting("razorpayKeyId");
  let secret: string;
  try { secret = decryptPaymentSecret(); }
  catch (error) {
    response.status(503).json({ error: error instanceof Error ? error.message : "Razorpay credentials could not be decrypted." });
    return;
  }
  if (!keyId || !secret) {
    response.status(503).json({ error: "Razorpay checkout is not fully configured." });
    return;
  }
  try {
    let razorpayOrderId = order.razorpay_order_id;
    if (!razorpayOrderId) {
      const providerOrder = await razorpayRequest("/orders", keyId, secret, {
        amount: Number(order.payment_due) * 100,
        currency: "INR",
        receipt: order.order_number,
        notes: { store_order_id: order.id },
      });
      razorpayOrderId = typeof providerOrder.id === "string" ? providerOrder.id : "";
      if (!razorpayOrderId) throw new Error("Razorpay did not return an order ID.");
      run("UPDATE orders SET razorpay_order_id = ?, updated_at = ? WHERE id = ?", [razorpayOrderId, new Date().toISOString(), order.id]);
    }
    response.json({ keyId, razorpayOrderId, amount: Number(order.payment_due) * 100, currency: "INR", orderNumber: order.order_number });
  } catch (error) {
    response.status(502).json({ error: error instanceof Error ? error.message : "Could not start Razorpay checkout." });
  }
});

router.post("/orders/:orderId/razorpay/verify", async (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const order = getRow<{ id: string; user_id: string; payment_due: number; status: string; payment_status: string; payment_provider: string; razorpay_order_id: string | null; razorpay_payment_id: string | null }>(
    "SELECT id, user_id, payment_due, status, payment_status, payment_provider, razorpay_order_id, razorpay_payment_id FROM orders WHERE id = ? AND user_id = ?",
    [request.params.orderId, user.id],
  );
  if (!order) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  const { razorpay_order_id: razorpayOrderId, razorpay_payment_id: razorpayPaymentId, razorpay_signature: signature } = request.body ?? {};
  if (order.payment_provider === "razorpay" && order.payment_status === "verified" && order.razorpay_order_id === razorpayOrderId && order.razorpay_payment_id === razorpayPaymentId) {
    const updated = getRow<Record<string, unknown>>("SELECT * FROM orders WHERE id = ?", [order.id]);
    response.json({ order: updated ? orderRecord(updated) : undefined });
    return;
  }
  if (order.payment_provider !== "razorpay" || order.status !== "awaiting_payment" || !order.razorpay_order_id || razorpayOrderId !== order.razorpay_order_id || typeof razorpayPaymentId !== "string" || razorpayPaymentId.length > 100 || !/^pay_[A-Za-z0-9]+$/.test(razorpayPaymentId) || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) {
    response.status(400).json({ error: "The Razorpay payment details do not match this order." });
    return;
  }
  let secret: string;
  try { secret = decryptPaymentSecret(); }
  catch (error) {
    response.status(503).json({ error: error instanceof Error ? error.message : "Razorpay credentials could not be decrypted." });
    return;
  }
  const expected = createHmac("sha256", secret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest();
  const provided = Buffer.from(signature, "hex");
  if (provided.length !== expected.length || !timingSafeEqual(expected, provided)) {
    response.status(400).json({ error: "The Razorpay signature could not be verified." });
    return;
  }
  try {
    let payment = await razorpayRequest(`/payments/${encodeURIComponent(razorpayPaymentId)}`, setting("razorpayKeyId"), secret);
    if (payment.status === "authorized") {
      payment = await razorpayRequest(`/payments/${encodeURIComponent(razorpayPaymentId)}/capture`, setting("razorpayKeyId"), secret, { amount: Number(order.payment_due) * 100, currency: "INR" });
    }
    if (payment.order_id !== razorpayOrderId || payment.status !== "captured" || Number(payment.amount) !== Number(order.payment_due) * 100 || payment.currency !== "INR") {
      response.status(409).json({ error: "Razorpay has not confirmed the correct captured amount for this order." });
      return;
    }
    const now = new Date().toISOString();
    run("UPDATE orders SET razorpay_payment_id = ?, status = 'processing', payment_status = 'verified', updated_at = ? WHERE id = ? AND status = 'awaiting_payment'", [razorpayPaymentId, now, order.id]);
    const updated = getRow<Record<string, unknown>>("SELECT * FROM orders WHERE id = ?", [order.id]);
    response.json({ order: updated ? orderRecord(updated) : undefined });
  } catch (error) {
    response.status(502).json({ error: error instanceof Error ? error.message : "Could not confirm payment with Razorpay." });
  }
});

router.post("/orders/:orderId/proof", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const order = getRow<{ id: string; status: string; payment_provider: string }>("SELECT id, status, payment_provider FROM orders WHERE id = ? AND user_id = ?", [request.params.orderId, user.id]);
  if (!order) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  if (order.status !== "awaiting_payment") {
    response.status(409).json({ error: "This order is not awaiting a payment screenshot." });
    return;
  }
  if (order.payment_provider !== "manual") {
    response.status(409).json({ error: "This order uses Razorpay checkout and does not accept manual payment screenshots." });
    return;
  }
  const dataUrl = request.body?.dataUrl;
  if (typeof dataUrl !== "string" || dataUrl.length > 5_600_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl) || Buffer.from(dataUrl.split(",")[1] ?? "", "base64").byteLength > 4 * 1024 * 1024) {
    response.status(400).json({ error: "Upload a PNG, JPG or WebP payment screenshot under 4 MB." });
    return;
  }
  const encoded = dataUrl.split(",")[1] ?? "";
  const detectedType = encoded.startsWith("iVBORw0KGgo") ? "png" : encoded.startsWith("/9j/") ? "jpeg" : encoded.startsWith("UklGR") ? "webp" : "unknown";
  if (detectedType !== dataUrl.match(/^data:image\/(png|jpeg|webp);base64,/)?.[1]) {
    response.status(400).json({ error: "The uploaded file is not a valid PNG, JPG or WebP screenshot." });
    return;
  }
  const now = new Date().toISOString();
  run("UPDATE orders SET proof_data = ?, status = 'payment_review', payment_status = 'proof_submitted', updated_at = ? WHERE id = ?", [dataUrl, now, order.id]);
  response.json({ ok: true, status: "payment_review" });
});

router.get("/orders", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const rows = allRows<Record<string, unknown>>("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC", [user.id]);
  response.json({ orders: rows.map(orderRecord) });
});

router.get("/orders/:orderId", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const row = getRow<Record<string, unknown>>("SELECT * FROM orders WHERE id = ? AND user_id = ?", [request.params.orderId, user.id]);
  if (!row) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  response.json({ order: orderRecord(row) });
});

router.get("/orders/:orderId/artwork/:itemIndex/:side", (request, response) => {
  const user = signedIn(request, response);
  if (!user) return;
  const row = getRow<{ items_json: string }>("SELECT items_json FROM orders WHERE id = ? AND user_id = ?", [request.params.orderId, user.id]);
  if (!row) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  sendOrderArtwork(response, row.items_json, request.params.itemIndex, request.params.side, request.query.download === "1");
});

router.get("/admin/orders", (request, response) => {
  if (!adminOnly(request, response)) return;
  const rows = allRows<Record<string, unknown>>("SELECT orders.*, users.email AS customer_email FROM orders JOIN users ON orders.user_id = users.id ORDER BY orders.created_at DESC LIMIT 200");
  response.json({ orders: rows.map((row) => ({ ...orderRecord(row), customerEmail: row.customer_email })) });
});

router.get("/admin/orders/:orderId/proof", (request, response) => {
  if (!adminOnly(request, response)) return;
  const row = getRow<{ proof_data: string | null }>("SELECT proof_data FROM orders WHERE id = ?", [request.params.orderId]);
  if (!row?.proof_data) {
    response.status(404).json({ error: "Payment screenshot not found." });
    return;
  }
  const match = row.proof_data.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!match) {
    response.status(500).json({ error: "Payment screenshot data is invalid." });
    return;
  }
  response.setHeader("Content-Type", match[1]);
  response.setHeader("Cache-Control", "private, no-store");
  response.send(Buffer.from(match[2], "base64"));
});

router.get("/admin/orders/:orderId/artwork/:itemIndex/:side", (request, response) => {
  if (!adminOnly(request, response)) return;
  const row = getRow<{ items_json: string }>("SELECT items_json FROM orders WHERE id = ?", [request.params.orderId]);
  if (!row) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  sendOrderArtwork(response, row.items_json, request.params.itemIndex, request.params.side, request.query.download === "1");
});

router.post("/admin/orders/:orderId/review", (request, response) => {
  if (!adminOnly(request, response)) return;
  const decision = request.body?.decision;
  const order = getRow<{ id: string; status: string; proof_data: string | null }>("SELECT id, status, proof_data FROM orders WHERE id = ?", [request.params.orderId]);
  if (!order) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  if (order.status !== "payment_review" || !order.proof_data || !(decision === "approve" || decision === "reject")) {
    response.status(409).json({ error: "This order is not awaiting payment review." });
    return;
  }
  const status = decision === "approve" ? "processing" : "cancelled";
  const paymentStatus = decision === "approve" ? "verified" : "rejected";
  run("UPDATE orders SET status = ?, payment_status = ?, updated_at = ? WHERE id = ?", [status, paymentStatus, new Date().toISOString(), order.id]);
  response.json({ ok: true, status, paymentStatus });
});

router.patch("/admin/orders/:orderId", (request, response) => {
  if (!adminOnly(request, response)) return;
  const status = request.body?.status;
  if (!(status === "shipped" || status === "delivered" || status === "cancelled")) {
    response.status(400).json({ error: "Invalid order status." });
    return;
  }
  const order = getRow<{ id: string; payment_status: string; status: string }>("SELECT id, payment_status, status FROM orders WHERE id = ?", [request.params.orderId]);
  if (!order) {
    response.status(404).json({ error: "Order not found." });
    return;
  }
  if (status !== "cancelled" && order.payment_status !== "verified") {
    response.status(409).json({ error: "Verify payment before fulfilling this order." });
    return;
  }
  if (order.status === "cancelled" || order.status === "delivered") {
    response.status(409).json({ error: "This order is already closed." });
    return;
  }
  const nextStatus: Record<string, string> = { processing: "shipped", shipped: "delivered" };
  if (status !== "cancelled" && nextStatus[order.status] !== status) {
    response.status(409).json({ error: "Order status must move forward one fulfillment step at a time." });
    return;
  }
  run("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", [status, new Date().toISOString(), order.id]);
  response.json({ ok: true, status });
});

router.post("/bulk-requests", (request, response) => {
  const user = currentUser(request);
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const phone = typeof request.body?.phone === "string" ? request.body.phone.replace(/\D/g, "") : "";
  const details = typeof request.body?.details === "string" ? request.body.details.trim() : "";
  const quantity = Number(request.body?.quantity);
  if (name.length < 2 || name.length > 100 || !validEmail(email) || !/^[6-9]\d{9}$/.test(phone) || !Number.isInteger(quantity) || quantity < 10 || quantity > 5000 || details.length > 2000) {
    response.status(400).json({ error: "Enter a name, valid email/mobile, quantity (10–5000), and brief details." });
    return;
  }
  const id = randomUUID();
  run("INSERT INTO bulk_requests (id, user_id, name, email, phone, quantity, details, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)", [id, user?.id ?? null, name, email, phone, quantity, details, new Date().toISOString()]);
  response.status(201).json({ ok: true, id });
});

router.get("/admin/bulk-requests", (request, response) => {
  if (!adminOnly(request, response)) return;
  response.json({ requests: allRows("SELECT * FROM bulk_requests ORDER BY created_at DESC LIMIT 200") });
});

export default router;
