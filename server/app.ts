import crypto from 'node:crypto';
import dotenv from 'dotenv';
import express, { Express, NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ESTIMATOR_PRICING,
  DEFAULT_PORTFOLIO_ITEMS,
} from '../src/data/tools.ts';
import type {
  EstimatorOption,
  EstimatorPricingConfig,
  FacebookInquiry,
  FacebookMessage,
  FacebookSyncErrorInfo,
  OrderSource,
  OrderStage,
  PortfolioCategory,
  PortfolioItem,
  ProfileCategory,
  ToolId,
  WorkshopOrder,
} from '../src/types.ts';

dotenv.config();

function stripBidiAndTrim(value: string): string {
  return value.replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '').trim();
}

function resolveEnvPassword(raw: string | undefined): string {
  const cleaned = stripBidiAndTrim(raw || '');
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    return cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function resolveFacebookAccessToken(): string {
  return resolveEnvPassword(process.env.FB_PAGE_ACCESS_TOKEN);
}

let cachedPageToken: {
  sourceToken: string;
  pageToken: string;
  resolvedAt: number;
} | null = null;
const PAGE_TOKEN_CACHE_TTL_MS = 15 * 60 * 1000;

async function resolveEffectivePageAccessToken(rawToken: string): Promise<string> {
  if (!rawToken) return '';
  if (
    cachedPageToken &&
    cachedPageToken.sourceToken === rawToken &&
    Date.now() - cachedPageToken.resolvedAt < PAGE_TOKEN_CACHE_TTL_MS
  ) {
    return cachedPageToken.pageToken;
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(
        FB_PAGE_ID
      )}?fields=access_token&access_token=${encodeURIComponent(rawToken)}`
    );
    if (res.ok) {
      const data = (await res.json()) as { access_token?: string };
      if (typeof data.access_token === 'string' && data.access_token.trim()) {
        const derived = data.access_token.trim();
        cachedPageToken = {
          sourceToken: rawToken,
          pageToken: derived,
          resolvedAt: Date.now(),
        };
        return derived;
      }
    }
  } catch {
    // Fall back to rawToken if exchange check encounters a transient error
  }

  return rawToken;
}

function classifyMetaGraphError(error?: {
  message?: string;
  code?: number;
  error_subcode?: number;
}): FacebookSyncErrorInfo {
  const rawMessage = (error?.message || '').trim();
  const fbCode = typeof error?.code === 'number' ? error.code : undefined;
  const fbSubcode =
    typeof error?.error_subcode === 'number' ? error.error_subcode : undefined;

  if (
    fbCode === 190 ||
    /error validating access token|session has been invalidated|session has expired|invalid oauth access token/i.test(
      rawMessage
    )
  ) {
    return {
      code: 'token_invalidated',
      message:
        'انتهت صلاحية رمز الوصول لصفحة فيسبوك (FB_PAGE_ACCESS_TOKEN) لأن كلمة مرور حساب فيسبوك تغيّرت أو قامت Meta بتحديث الجلسة لأسباب أمنية.',
      rawMessage: rawMessage || undefined,
      fbCode,
      fbSubcode,
    };
  }

  if (
    fbSubcode === 2018278 ||
    fbSubcode === 2018065 ||
    /outside of allowed window|outside the allowed window|24[\s-]*hour/i.test(
      rawMessage
    )
  ) {
    return {
      code: 'window_expired',
      message:
        'مضى أكثر من 24 ساعة على آخر رسالة من العميل (نافذة المراسلة المسموحة في ماسنجر). لا يسمح فيسبوك بإرسال رد عبر API بعد انتهاء الـ 24 ساعة؛ يمكنك الرد مباشرة من صندوق رسائل Meta Business Suite.',
      rawMessage: rawMessage || undefined,
      fbCode,
      fbSubcode,
    };
  }

  if (
    /advanced access|app review|development mode|does not have the capability|not allowed to send|cannot be sent to this user/i.test(
      rawMessage
    )
  ) {
    return {
      code: 'app_mode_or_review',
      message:
        'تطبيق فيسبوك في وضع التطوير (Development Mode) أو لم يحصل بعد على صلاحية Advanced Access لـ pages_messaging. يمكنك الرد على حسابات المسؤولين والمختبرين فقط حتى يتم تحويل التطبيق إلى Live Mode ومراجعة الصلاحية.',
      rawMessage: rawMessage || undefined,
      fbCode,
      fbSubcode,
    };
  }

  if (
    fbCode === 10 ||
    fbCode === 200 ||
    fbCode === 294 ||
    /permissions? error|requires? .* permission/i.test(rawMessage)
  ) {
    return {
      code: 'permission_error',
      message:
        'رفض فيسبوك الإرسال بسبب الصلاحيات أو قيود التطبيق (تأكد من تفعيل صلاحية pages_messaging على الرمز، وأن التطبيق في وضع Live Mode أو العميل ضمن مختبري التطبيق، وأن آخر رسالة خلال 24 ساعة).',
      rawMessage: rawMessage || undefined,
      fbCode,
      fbSubcode,
    };
  }

  if (
    fbCode === 4 ||
    fbCode === 17 ||
    fbCode === 613 ||
    /rate limit|too many calls/i.test(rawMessage)
  ) {
    return {
      code: 'rate_limit',
      message:
        'تم تجاوز حد الطلبات المؤقت من Meta Graph API. يرجى الانتظار عدة دقائق ثم إعادة المحاولة.',
      rawMessage: rawMessage || undefined,
      fbCode,
      fbSubcode,
    };
  }

  return {
    code: 'unknown',
    message: rawMessage || 'تعذر المزامنة مع Meta Graph API.',
    rawMessage: rawMessage || undefined,
    fbCode,
    fbSubcode,
  };
}

const FB_PAGE_ID =
  resolveEnvPassword(process.env.FB_PAGE_ID) || '61596916040640';
const FB_PAGE_URL = `https://www.facebook.com/profile.php?id=${FB_PAGE_ID}`;
const FB_VERIFY_TOKEN =
  resolveEnvPassword(process.env.FB_VERIFY_TOKEN) ||
  'aluminum_workshop_webhook_verify';

const DEFAULT_ADMIN_PASSWORD = 'MagedTal@2026';
const CONFIGURED_ADMIN_PASSWORD = resolveEnvPassword(process.env.ADMIN_PASSWORD);
const ADMIN_PASSWORD = CONFIGURED_ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;
const USING_DEFAULT_PASSWORD = !CONFIGURED_ADMIN_PASSWORD;
const FIREBASE_PROJECT_ID =
  resolveEnvPassword(process.env.FIREBASE_PROJECT_ID) || 'august-bond-448621-a2';
const ADMIN_GOOGLE_EMAIL = (
  resolveEnvPassword(process.env.ADMIN_GOOGLE_EMAIL) || 'mohamedmaged3g@gmail.com'
).toLowerCase();
const GOOGLE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const res = await fetch(GOOGLE_X509_CERTS_URL);
  if (!res.ok) {
    throw new Error('تعذر تحميل شهادات التحقق من Google');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

async function verifyFirebaseAdminIdToken(
  idToken: string
): Promise<{ email: string; uid: string }> {
  if (!idToken || idToken.length > 8192) {
    throw new Error('رمز التحقق من Google غير صالح.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('تنسيق رمز التحقق من Google غير صحيح.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  try {
    header = JSON.parse(
      Buffer.from(headerB64, 'base64url').toString('utf-8')
    ) as { alg?: string; kid?: string };
  } catch {
    throw new Error('تعذر قراءة ترويسة رمز التحقق من Google.');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('خوارزمية توقيع رمز Google غير مدعومة.');
  }

  const certs = await getGoogleSecureTokenCerts();
  const certPem = Object.prototype.hasOwnProperty.call(certs, header.kid)
    ? certs[header.kid]
    : undefined;
  if (!certPem) {
    throw new Error('شهادة التوقيع الخاصة برمز Google غير موجودة أو منتهية.');
  }

  const verified = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    certPem,
    Buffer.from(sigB64, 'base64url')
  );
  if (!verified) {
    throw new Error('فشل التحقق التشفيري من رمز Google.');
  }

  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8')
    ) as typeof payload;
  } catch {
    throw new Error('تعذر قراءة بيانات رمز التحقق من Google.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== expectedIss) {
    throw new Error('رمز Google لا ينتمي لمشروع Firebase الخاص بهذا التطبيق.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('معرّف حساب Google مفقود.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('انتهت صلاحية جلسة Google، يرجى إعادة تسجيل الدخول.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('توقيت رمز Google غير صالح.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('توقيت مصادقة Google غير صالح.');
  }
  if (payload.email_verified !== true || !payload.email) {
    throw new Error('يجب أن يكون البريد الإلكتروني لحساب Google موثقاً.');
  }
  if (payload.email.toLowerCase() !== ADMIN_GOOGLE_EMAIL) {
    throw new Error(
      'هذا الحساب غير مخوّل للدخول إلى لوحة الإدارة. يرجى استخدام حساب المدير المسجل.'
    );
  }

  return { email: payload.email.toLowerCase(), uid: payload.sub };
}

const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() ||
  crypto
    .createHash('sha256')
    .update(`${ADMIN_PASSWORD}_magedtal_session_secret_v1`)
    .digest('hex');
const SESSION_COOKIE_NAME = 'magedtal_admin_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function resolveRedisConfig(): { url: string; token: string } {
  const directPairs: Array<[string | undefined, string | undefined]> = [
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
    [process.env.STORAGE_REST_API_URL, process.env.STORAGE_REST_API_TOKEN],
    [process.env.REDIS_REST_URL, process.env.REDIS_REST_TOKEN],
  ];

  for (const [rawUrl, rawToken] of directPairs) {
    const url = resolveEnvPassword(rawUrl).replace(/\/$/, '');
    const token = resolveEnvPassword(rawToken);
    if (/^https:\/\/.+/i.test(url) && token) {
      return { url, token };
    }
  }

  // Also detect custom Vercel Marketplace prefixes (e.g. STORAGE_KV_REST_API_URL)
  for (const [key, val] of Object.entries(process.env)) {
    if (!val) continue;
    const match = key.match(/^([A-Z0-9_]+?)_(REDIS_REST|KV_REST_API)_URL$/);
    if (!match) continue;
    const tokenKey = `${match[1]}_${match[2]}_TOKEN`;
    const url = resolveEnvPassword(val).replace(/\/$/, '');
    const token = resolveEnvPassword(process.env[tokenKey]);
    if (/^https:\/\/.+/i.test(url) && token) {
      return { url, token };
    }
  }

  return { url: '', token: '' };
}

const REDIS_CONFIG = resolveRedisConfig();
const REDIS_REST_URL = REDIS_CONFIG.url;
const REDIS_REST_TOKEN = REDIS_CONFIG.token;
const PERSISTENT_DB_CONFIGURED = Boolean(REDIS_REST_URL && REDIS_REST_TOKEN);
const REDIS_STORE_KEY = 'magedtal:workshop:store:v1';

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'workshop-data')
  : path.join(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'workshop.json');

interface AdminAuthConfig {
  passwordHash?: string;
  salt?: string;
  tokenVersion: number;
  updatedAt?: string;
}

interface StoreData {
  orders: WorkshopOrder[];
  inquiries: FacebookInquiry[];
  nextOrderSeq: number;
  nextQuoteSeq: number;
  pricingConfig?: EstimatorPricingConfig;
  portfolioItems?: PortfolioItem[];
  adminAuth?: AdminAuthConfig;
}

function cloneDefaultPortfolio(): PortfolioItem[] {
  return DEFAULT_PORTFOLIO_ITEMS.map((item) => ({ ...item }));
}

function isValidPortfolioImageSrc(src: string): boolean {
  if (!src || src.length > 360_000) return false;
  if (/^https?:\/\/\S+$/i.test(src) && src.length <= 1000) return true;
  if (/^\/(src\/assets|assets)\/[a-zA-Z0-9_./-]+$/.test(src) && src.length <= 400) {
    return true;
  }
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src)) {
    return true;
  }
  return false;
}

function normalizePortfolioFilter(raw: unknown): PortfolioCategory {
  if (raw === 'kitchens' || raw === 'windows' || raw === 'facades') {
    return raw;
  }
  return 'kitchens';
}

function getPortfolioList(store: StoreData): PortfolioItem[] {
  if (Array.isArray(store.portfolioItems)) {
    return store.portfolioItems;
  }
  return cloneDefaultPortfolio();
}

function cloneDefaultPricing(): EstimatorPricingConfig {
  return {
    items: DEFAULT_ESTIMATOR_PRICING.items.map((item) => ({ ...item })),
    premiumIncreasePercent: DEFAULT_ESTIMATOR_PRICING.premiumIncreasePercent,
  };
}

function normalizePricingConfig(raw?: unknown): EstimatorPricingConfig {
  if (!raw || typeof raw !== 'object') {
    return cloneDefaultPricing();
  }
  const obj = raw as Partial<EstimatorPricingConfig>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const validItems: EstimatorOption[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object') continue;
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    if (!label) continue;
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `type_${i + 1}`;
    const unitLabel =
      typeof item.unitLabel === 'string' && item.unitLabel.trim()
        ? item.unitLabel.trim()
        : 'المساحة الإجمالية بالمتر المربع (م²)';
    const formInterest =
      typeof item.formInterest === 'string' && item.formInterest.trim()
        ? item.formInterest.trim()
        : label;
    const minRate = Math.max(0, Math.round(Number(item.minRate) || 0));
    const maxRate = Math.max(minRate, Math.round(Number(item.maxRate) || minRate));
    const minQty = Math.max(1, Math.round(Number(item.minQty) || 1));
    const maxQty = Math.max(minQty, Math.round(Number(item.maxQty) || 40));
    const defaultQty = Math.min(
      maxQty,
      Math.max(minQty, Math.round(Number(item.defaultQty) || minQty))
    );

    validItems.push({
      id,
      label,
      formInterest,
      unitLabel,
      minRate,
      maxRate,
      defaultQty,
      minQty,
      maxQty,
    });
  }

  const rawPercent = Number(obj.premiumIncreasePercent);
  const premiumIncreasePercent = Number.isFinite(rawPercent)
    ? Math.min(100, Math.max(0, Math.round(rawPercent)))
    : DEFAULT_ESTIMATOR_PRICING.premiumIncreasePercent;

  return {
    items:
      validItems.length > 0
        ? validItems
        : cloneDefaultPricing().items,
    premiumIncreasePercent,
    ...(typeof obj.updatedAt === 'string' ? { updatedAt: obj.updatedAt } : {}),
  };
}

function normalizeProfileType(
  value?: unknown,
  fallbackText?: string
): ProfileCategory {
  if (value === 'upvc') return 'upvc';
  if (value === 'aluminum') return 'aluminum';
  if (
    fallbackText &&
    /upvc|يو\s*بي\s*في\s*سي|بي\s*في\s*سي/i.test(fallbackText)
  ) {
    return 'upvc';
  }
  return 'aluminum';
}

function normalizeStore(raw: unknown): StoreData {
  const parsed = (raw && typeof raw === 'object' ? raw : {}) as Partial<StoreData>;
  const rawOrders = Array.isArray(parsed.orders) ? parsed.orders : [];
  const rawInquiries = Array.isArray(parsed.inquiries) ? parsed.inquiries : [];

  return {
    orders: rawOrders.map((order) => ({
      ...order,
      profileType: normalizeProfileType(order.profileType, order.projectType),
    })),
    inquiries: rawInquiries.map((inq) => ({
      ...inq,
      ...(inq.profileType || /upvc|يو\s*بي\s*في\s*سي/i.test(inq.projectInterest || '')
        ? {
            profileType: normalizeProfileType(
              inq.profileType,
              inq.projectInterest
            ),
          }
        : {}),
    })),
    nextOrderSeq:
      typeof parsed.nextOrderSeq === 'number' ? parsed.nextOrderSeq : 101,
    nextQuoteSeq:
      typeof parsed.nextQuoteSeq === 'number' ? parsed.nextQuoteSeq : 1001,
    pricingConfig: normalizePricingConfig(parsed.pricingConfig),
    adminAuth: normalizeAdminAuth(parsed.adminAuth),
  };
}

function normalizeAdminAuth(raw?: unknown): AdminAuthConfig {
  if (!raw || typeof raw !== 'object') {
    return { tokenVersion: 1 };
  }
  const obj = raw as Partial<AdminAuthConfig>;
  const tokenVersion =
    typeof obj.tokenVersion === 'number' && Number.isFinite(obj.tokenVersion) && obj.tokenVersion >= 1
      ? Math.floor(obj.tokenVersion)
      : 1;
  const hasHash =
    typeof obj.passwordHash === 'string' &&
    obj.passwordHash.length > 0 &&
    typeof obj.salt === 'string' &&
    obj.salt.length > 0;
  return {
    tokenVersion,
    ...(hasHash
      ? {
          passwordHash: obj.passwordHash,
          salt: obj.salt,
          updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
        }
      : {}),
  };
}

function readLocalStore(): StoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
      const initial: StoreData = {
        orders: [],
        inquiries: [],
        nextOrderSeq: 101,
        nextQuoteSeq: 1001,
        pricingConfig: cloneDefaultPricing(),
      };
      fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf-8');
      return initial;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    return normalizeStore(JSON.parse(raw));
  } catch {
    return {
      orders: [],
      inquiries: [],
      nextOrderSeq: 101,
      nextQuoteSeq: 1001,
      pricingConfig: cloneDefaultPricing(),
    };
  }
}

function writeLocalStore(data: StoreData): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // Ignore storage write errors in restricted environments
  }
}

async function loadStore(): Promise<StoreData> {
  if (PERSISTENT_DB_CONFIGURED) {
    try {
      const res = await fetch(
        `${REDIS_REST_URL}/get/${encodeURIComponent(REDIS_STORE_KEY)}`,
        {
          headers: { Authorization: `Bearer ${REDIS_REST_TOKEN}` },
        }
      );
      if (res.ok) {
        const json = (await res.json()) as { result?: string | null };
        if (typeof json.result === 'string' && json.result.length > 0) {
          let parsed: unknown = JSON.parse(json.result);
          if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed);
          }
          return normalizeStore(parsed);
        }
        const seed = readLocalStore();
        await saveStore(seed);
        return seed;
      }
    } catch {
      // Fallback to file store on transient network failure
    }
  }
  return readLocalStore();
}

async function saveStore(data: StoreData): Promise<void> {
  writeLocalStore(data);
  if (PERSISTENT_DB_CONFIGURED) {
    try {
      await fetch(REDIS_REST_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${REDIS_REST_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(['SET', REDIS_STORE_KEY, JSON.stringify(data)]),
      });
    } catch {
      // Fallback already persisted locally
    }
  }
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function timingSafeMatch(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashAdminPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function getAdminPasswordSource(store: StoreData): 'dashboard' | 'env' | 'default' {
  if (store.adminAuth?.passwordHash && store.adminAuth?.salt) {
    return 'dashboard';
  }
  return USING_DEFAULT_PASSWORD ? 'default' : 'env';
}

function verifyAdminPassword(candidate: string, store: StoreData): boolean {
  if (store.adminAuth?.passwordHash && store.adminAuth?.salt) {
    const derived = hashAdminPassword(candidate, store.adminAuth.salt);
    return timingSafeMatch(derived, store.adminAuth.passwordHash);
  }
  return timingSafeMatch(candidate, ADMIN_PASSWORD);
}

function signSessionToken(tokenVersion = 1): string {
  const exp = Date.now() + SESSION_TTL_MS;
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = Buffer.from(
    JSON.stringify({ exp, nonce, v: tokenVersion })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(
  token: string | undefined,
  expectedVersion = 1
): boolean {
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.', 2);
  if (!payload || !sig) return false;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  if (!timingSafeMatch(sig, expectedSig)) return false;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8')
    ) as { exp?: number; v?: number };
    const tokenVer = typeof parsed.v === 'number' ? parsed.v : 1;
    return (
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now() &&
      tokenVer === expectedVersion
    );
  } catch {
    return false;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function extractSessionToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME];
}

function isAdminAuthenticated(req: Request, store?: StoreData): boolean {
  const expectedVersion = store?.adminAuth?.tokenVersion ?? 1;
  return verifySessionToken(extractSessionToken(req), expectedVersion);
}

async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const store = await loadStore();
  if (!isAdminAuthenticated(req, store)) {
    res.status(401).json({ error: 'يلزم تسجيل الدخول لإدارة الورشة' });
    return;
  }
  next();
}

const rateBuckets = new Map<string, number[]>();

function checkRateLimit(
  req: Request,
  bucketPrefix: string,
  maxHits: number,
  windowMs: number
): boolean {
  const ip =
    (typeof req.ip === 'string' && req.ip) ||
    req.socket.remoteAddress ||
    'unknown';
  const key = `${bucketPrefix}:${ip}`;
  const now = Date.now();
  const hits = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    rateBuckets.set(key, hits);
    return false;
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  return true;
}

const STAGE_LABELS: Record<OrderStage, string> = {
  design_3d: 'التصميم ثلاثي الأبعاد 3D',
  takhseem: 'التخصيم وتجهيز قوائم التقطيع',
  costing: 'التسعير والاعتماد النهائي',
  fabrication: 'التصنيع والتجميع بالورشة',
  delivery: 'التسليم والتركيب بالموقع',
};

const PROFILE_LABELS: Record<ProfileCategory, string> = {
  aluminum: 'ألومنيوم',
  upvc: 'UPVC',
};

async function fetchFacebookSenderName(
  psid: string,
  accessToken: string
): Promise<string> {
  try {
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(
      psid
    )}?fields=name,first_name,last_name&access_token=${encodeURIComponent(
      accessToken
    )}`;
    const res = await fetch(url);
    if (!res.ok) return `عميل فيسبوك (${psid.slice(-4)})`;
    const data = (await res.json()) as {
      name?: string;
      first_name?: string;
      last_name?: string;
    };
    return (
      data.name ||
      [data.first_name, data.last_name].filter(Boolean).join(' ') ||
      `عميل فيسبوك (${psid.slice(-4)})`
    );
  } catch {
    return `عميل فيسبوك (${psid.slice(-4)})`;
  }
}

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
      timestamp: new Date().toISOString(),
    });
  });

  // --- Admin Auth Routes ---
  app.get('/api/auth/session', async (req: Request, res: Response) => {
    const store = await loadStore();
    const passwordSource = getAdminPasswordSource(store);
    res.json({
      authenticated: isAdminAuthenticated(req, store),
      usingDefaultPassword: passwordSource === 'default',
      passwordSource,
      passwordUpdatedAt: store.adminAuth?.updatedAt ?? null,
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, 'login', 10, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'تم تجاوز عدد محاولات تسجيل الدخول، يرجى الانتظار 15 دقيقة.',
      });
      return;
    }

    const { password } = req.body as { password?: string };
    const normalizedInput =
      typeof password === 'string' ? stripBidiAndTrim(password) : '';
    if (!normalizedInput) {
      res.status(400).json({ error: 'يرجى إدخال كلمة مرور الإدارة' });
      return;
    }

    const store = await loadStore();
    const passwordSource = getAdminPasswordSource(store);

    if (!verifyAdminPassword(normalizedInput, store)) {
      const detail =
        passwordSource === 'dashboard'
          ? 'كلمة المرور غير صحيحة (يتم التحقق حالياً باستخدام كلمة المرور التي تم تعيينها من لوحة المدير)'
          : passwordSource === 'env'
          ? 'كلمة المرور غير صحيحة (يتم التحقق حالياً باستخدام كلمة المرور المخصصة في متغير ADMIN_PASSWORD)'
          : 'كلمة المرور غير صحيحة — هذا الخادم يعمل حالياً بكلمة المرور الافتراضية لعدم ضبط متغير ADMIN_PASSWORD عليه بعد. يمكنك الدخول مباشرة بزر «دخول المدير بحساب جوجل» أعلاه.';
      res.status(401).json({
        error: detail,
        usingDefaultPassword: passwordSource === 'default',
        passwordSource,
      });
      return;
    }

    const tokenVersion = store.adminAuth?.tokenVersion ?? 1;
    const token = signSessionToken(tokenVersion);
    const isSecure =
      req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });

    res.json({
      ok: true,
      token,
      usingDefaultPassword: passwordSource === 'default',
      passwordSource,
      passwordUpdatedAt: store.adminAuth?.updatedAt ?? null,
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
    });
  });

  app.post('/api/auth/google-admin', async (req: Request, res: Response) => {
    if (!checkRateLimit(req, 'login_google', 12, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'تم تجاوز عدد محاولات تسجيل الدخول، يرجى الانتظار 15 دقيقة.',
      });
      return;
    }

    const { idToken } = req.body as { idToken?: string };
    if (typeof idToken !== 'string' || !idToken.trim()) {
      res.status(400).json({ error: 'رمز التحقق من Google مطلوب.' });
      return;
    }

    try {
      await verifyFirebaseAdminIdToken(idToken.trim());
    } catch (err) {
      res.status(403).json({
        error:
          err instanceof Error
            ? err.message
            : 'تعذر التحقق من حساب المدير عبر Google.',
      });
      return;
    }

    const store = await loadStore();
    const passwordSource = getAdminPasswordSource(store);
    const tokenVersion = store.adminAuth?.tokenVersion ?? 1;
    const token = signSessionToken(tokenVersion);
    const isSecure =
      req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });

    res.json({
      ok: true,
      token,
      usingDefaultPassword: passwordSource === 'default',
      passwordSource,
      passwordUpdatedAt: store.adminAuth?.updatedAt ?? null,
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
    });
  });

  app.put('/api/auth/password', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };

    const currentPassword =
      typeof body.currentPassword === 'string'
        ? stripBidiAndTrim(body.currentPassword)
        : '';
    const newPassword =
      typeof body.newPassword === 'string'
        ? stripBidiAndTrim(body.newPassword)
        : '';
    const confirmPassword =
      typeof body.confirmPassword === 'string'
        ? stripBidiAndTrim(body.confirmPassword)
        : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية أولاً.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({
        error: 'كلمة المرور الجديدة يجب أن تتكون من 6 أحرف أو أرقام على الأقل.',
      });
      return;
    }
    if (newPassword.length > 128) {
      res.status(400).json({ error: 'كلمة المرور الجديدة طويلة جداً.' });
      return;
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      res.status(400).json({ error: 'تأكيد كلمة المرور الجديدة غير متطابق.' });
      return;
    }

    const store = await loadStore();
    if (!verifyAdminPassword(currentPassword, store)) {
      res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({
        error: 'يرجى اختيار كلمة مرور جديدة مختلفة عن كلمة المرور الحالية.',
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashAdminPassword(newPassword, salt);
    const nextVersion = (store.adminAuth?.tokenVersion ?? 1) + 1;
    const updatedAt = new Date().toISOString();

    store.adminAuth = {
      passwordHash,
      salt,
      tokenVersion: nextVersion,
      updatedAt,
    };
    await saveStore(store);

    const token = signSessionToken(nextVersion);
    const isSecure =
      req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });

    res.json({
      ok: true,
      token,
      usingDefaultPassword: false,
      passwordSource: 'dashboard',
      passwordUpdatedAt: updatedAt,
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
    });
  });

  app.post('/api/auth/password/reset', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body as { currentPassword?: string };
    const currentPassword =
      typeof body.currentPassword === 'string'
        ? stripBidiAndTrim(body.currentPassword)
        : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية للتأكيد.' });
      return;
    }

    const store = await loadStore();
    if (!verifyAdminPassword(currentPassword, store)) {
      res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }

    const nextVersion = (store.adminAuth?.tokenVersion ?? 1) + 1;
    store.adminAuth = {
      tokenVersion: nextVersion,
    };
    await saveStore(store);

    const passwordSource = getAdminPasswordSource(store);
    const token = signSessionToken(nextVersion);
    const isSecure =
      req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });

    res.json({
      ok: true,
      token,
      usingDefaultPassword: passwordSource === 'default',
      passwordSource,
      passwordUpdatedAt: null,
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
    });
  });

  app.post('/api/auth/logout', (_req: Request, res: Response) => {
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  // --- Meter Pricing Configuration API ---
  app.get('/api/pricing', async (_req: Request, res: Response) => {
    const store = await loadStore();
    res.json({ pricing: normalizePricingConfig(store.pricingConfig) });
  });

  app.put('/api/pricing', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body as Partial<EstimatorPricingConfig>;
    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'يجب إضافة نوع واحد على الأقل لتحديد سعر المتر.' });
      return;
    }

    for (const item of body.items) {
      const label = typeof item?.label === 'string' ? item.label.trim() : '';
      if (!label) {
        res.status(400).json({ error: 'يرجى كتابة اسم واضح لكل نوع قبل الحفظ.' });
        return;
      }
      const minRate = Number(item.minRate);
      const maxRate = Number(item.maxRate);
      if (!Number.isFinite(minRate) || minRate < 0 || !Number.isFinite(maxRate) || maxRate < 0) {
        res.status(400).json({ error: `سعر المتر غير صالح للنوع: ${label}` });
        return;
      }
      if (maxRate < minRate) {
        res.status(400).json({
          error: `الحد الأقصى لسعر المتر يجب أن يكون أكبر من أو يساوي الحد الأدنى للنوع: ${label}`,
        });
        return;
      }
    }

    const store = await loadStore();
    const nextConfig = normalizePricingConfig({
      items: body.items,
      premiumIncreasePercent: body.premiumIncreasePercent,
      updatedAt: new Date().toISOString(),
    });
    store.pricingConfig = nextConfig;
    await saveStore(store);
    res.json({ pricing: nextConfig });
  });

  app.post('/api/pricing/reset', requireAdmin, async (_req: Request, res: Response) => {
    const store = await loadStore();
    const resetConfig: EstimatorPricingConfig = {
      ...cloneDefaultPricing(),
      updatedAt: new Date().toISOString(),
    };
    store.pricingConfig = resetConfig;
    await saveStore(store);
    res.json({ pricing: resetConfig });
  });

  // --- Portfolio Gallery Management API (Public Read, Admin Write) ---
  app.get('/api/portfolio', async (_req: Request, res: Response) => {
    const store = await loadStore();
    res.json({ items: getPortfolioList(store) });
  });

  app.post('/api/portfolio', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body as Partial<PortfolioItem>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const specs = typeof body.specs === 'string' ? body.specs.trim() : '';
    const details = typeof body.details === 'string' ? body.details.trim() : '';
    const image = typeof body.image === 'string' ? body.image.trim() : '';
    const formInterest =
      typeof body.formInterest === 'string' && body.formInterest.trim()
        ? body.formInterest.trim()
        : category || title;
    const filter = normalizePortfolioFilter(body.filter);

    if (!title || title.length > 140) {
      res.status(400).json({ error: 'عنوان المشروع مطلوب (بحد أقصى 140 حرف).' });
      return;
    }
    if (!category || category.length > 80) {
      res.status(400).json({ error: 'تصنيف العمل مطلوب.' });
      return;
    }
    if (!isValidPortfolioImageSrc(image)) {
      res.status(400).json({
        error: 'يرجى رفع صورة صالحة (JPG / PNG / WebP) أو إدخال رابط صورة https:// صحيح.',
      });
      return;
    }

    const store = await loadStore();
    const current = getPortfolioList(store);
    if (current.length >= 40) {
      res.status(400).json({ error: 'تم الوصول للحد الأقصى لعدد أعمال المعرض (40 عمل).' });
      return;
    }

    const newItem: PortfolioItem = {
      id: createId('proj'),
      filter,
      title,
      category,
      formInterest: formInterest.slice(0, 120),
      specs: specs.slice(0, 200),
      details: details.slice(0, 600),
      image,
      alt: (typeof body.alt === 'string' && body.alt.trim() ? body.alt.trim() : title).slice(0, 160),
      updatedAt: new Date().toISOString(),
    };

    store.portfolioItems = [newItem, ...current];
    await saveStore(store);
    res.status(201).json({ item: newItem, items: store.portfolioItems });
  });

  app.put('/api/portfolio/:id', requireAdmin, async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const store = await loadStore();
    const current = getPortfolioList(store);
    const idx = current.findIndex((p) => p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'المشروع غير موجود في المعرض.' });
      return;
    }

    const body = req.body as Partial<PortfolioItem>;
    const existing = current[idx];
    const title =
      typeof body.title === 'string' ? body.title.trim() : existing.title;
    const category =
      typeof body.category === 'string' ? body.category.trim() : existing.category;
    const specs =
      typeof body.specs === 'string' ? body.specs.trim() : existing.specs;
    const details =
      typeof body.details === 'string' ? body.details.trim() : existing.details;
    const image =
      typeof body.image === 'string' && body.image.trim()
        ? body.image.trim()
        : existing.image;
    const formInterest =
      typeof body.formInterest === 'string' && body.formInterest.trim()
        ? body.formInterest.trim()
        : existing.formInterest;
    const filter =
      body.filter !== undefined
        ? normalizePortfolioFilter(body.filter)
        : existing.filter;

    if (!title || title.length > 140) {
      res.status(400).json({ error: 'عنوان المشروع مطلوب (بحد أقصى 140 حرف).' });
      return;
    }
    if (!category || category.length > 80) {
      res.status(400).json({ error: 'تصنيف العمل مطلوب.' });
      return;
    }
    if (!isValidPortfolioImageSrc(image)) {
      res.status(400).json({
        error: 'يرجى اختيار صورة صالحة أو رابط صورة https:// صحيح.',
      });
      return;
    }

    const updated: PortfolioItem = {
      ...existing,
      filter,
      title,
      category,
      formInterest: formInterest.slice(0, 120),
      specs: specs.slice(0, 200),
      details: details.slice(0, 600),
      image,
      alt: (typeof body.alt === 'string' && body.alt.trim() ? body.alt.trim() : title).slice(0, 160),
      updatedAt: new Date().toISOString(),
    };

    const nextList = [...current];
    nextList[idx] = updated;
    store.portfolioItems = nextList;
    await saveStore(store);
    res.json({ item: updated, items: nextList });
  });

  app.delete('/api/portfolio/:id', requireAdmin, async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const store = await loadStore();
    const current = getPortfolioList(store);
    const nextList = current.filter((p) => p.id !== id);
    if (nextList.length === current.length) {
      res.status(404).json({ error: 'المشروع غير موجود.' });
      return;
    }
    store.portfolioItems = nextList;
    await saveStore(store);
    res.json({ ok: true, items: nextList });
  });

  app.post('/api/portfolio/reset', requireAdmin, async (_req: Request, res: Response) => {
    const store = await loadStore();
    const defaults = cloneDefaultPortfolio();
    store.portfolioItems = defaults;
    await saveStore(store);
    res.json({ items: defaults });
  });

  app.get('/privacy', (_req: Request, res: Response) => {
    res.type('html').send(`<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>سياسة الخصوصية - ماجدتال</title></head>
<body style="font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.8;color:#0f172a">
  <h1>سياسة الخصوصية</h1>
  <p>تُستخدم هذه المنصة حصرياً لإدارة طلبات وأعمال ورشة الألومنيوم والمطابخ والرد على استفسارات العملاء الواردة عبر الموقع الإلكتروني أو صفحة ماجدتال على فيسبوك ماسنجر.</p>
  <p>يتم استخدام اسم العميل ورقم الهاتف وتفاصيل المقاسات وصور الموقع فقط لغرض الرد على الاستفسارات وتجهيز عروض الأسعار وأوامر الشغل، ولا تتم مشاركة أي بيانات مع أطراف خارجية.</p>
  <p>للاستفسار أو طلب حذف البيانات: <strong>mohamedmaged_3@yahoo.com</strong></p>
</body>
</html>`);
  });

  app.get('/data-deletion', (_req: Request, res: Response) => {
    res.type('html').send(`<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>حذف بيانات المستخدم - ماجدتال</title></head>
<body style="font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.8;color:#0f172a">
  <h1>تعليمات حذف بيانات المستخدم</h1>
  <p>إذا تواصلت معنا عبر الموقع أو صفحة فيسبوك وترغب في حذف سجل محادثتك وبيانات التواصل الخاصة بك من نظام إدارة الورشة:</p>
  <ol>
    <li>أرسل رسالة إلينا عبر صفحة فيسبوك أو عبر البريد الإلكتروني: <strong>mohamedmaged_3@yahoo.com</strong> بعنوان "طلب حذف البيانات".</li>
    <li>سيتم حذف جميع الرسائل وبيانات العميل المرتبطة من قاعدة بيانات الورشة خلال 48 ساعة.</li>
  </ol>
</body>
</html>`);
  });

  // --- Orders API (Admin Protected) ---
  app.get('/api/orders', requireAdmin, async (_req: Request, res: Response) => {
    const store = await loadStore();
    const sorted = [...store.orders].sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    res.json({ orders: sorted });
  });

  app.post('/api/orders', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body as Partial<WorkshopOrder>;
    if (!body.clientName || !body.clientName.trim()) {
      res.status(400).json({ error: 'اسم العميل مطلوب' });
      return;
    }

    const store = await loadStore();
    const now = new Date().toISOString();
    const seq = store.nextOrderSeq;
    store.nextOrderSeq += 1;

    const profileType = normalizeProfileType(body.profileType, body.projectType);

    const newOrder: WorkshopOrder = {
      id: createId('ord'),
      code: body.code || `ALM-${seq}`,
      clientName: body.clientName.trim(),
      clientPhone: (body.clientPhone || '').trim(),
      source: (body.source as OrderSource) || 'direct',
      profileType,
      ...(typeof body.profileSystem === 'string' && body.profileSystem.trim()
        ? { profileSystem: body.profileSystem.trim() }
        : {}),
      projectType: (
        body.projectType ||
        (profileType === 'upvc' ? 'شبابيك وأبواب UPVC' : 'مطبخ ألومنيوم')
      ).trim(),
      dimensionsNote: (body.dimensionsNote || '').trim(),
      stage: (body.stage as OrderStage) || 'design_3d',
      activeToolId: (body.activeToolId as ToolId) || 'kitchen-3d-studio',
      totalCost: Number.isFinite(Number(body.totalCost))
        ? Number(body.totalCost)
        : 0,
      paidDeposit: Number.isFinite(Number(body.paidDeposit))
        ? Number(body.paidDeposit)
        : 0,
      linkedInquiryId: body.linkedInquiryId,
      createdAt: body.createdAt || now,
      updatedAt: now,
    };

    store.orders.unshift(newOrder);

    if (newOrder.linkedInquiryId) {
      const idx = store.inquiries.findIndex(
        (inq) => inq.id === newOrder.linkedInquiryId
      );
      if (idx !== -1) {
        store.inquiries[idx].status = 'converted';
        store.inquiries[idx].linkedOrderId = newOrder.id;
        store.inquiries[idx].updatedAt = now;
      }
    }

    await saveStore(store);
    res.status(201).json({ order: newOrder });
  });

  app.patch('/api/orders/:id', requireAdmin, async (req: Request, res: Response) => {
    const { id } = req.params;
    const body = req.body as Partial<WorkshopOrder>;
    const store = await loadStore();
    const idx = store.orders.findIndex((o) => o.id === id);

    if (idx === -1) {
      res.status(404).json({ error: 'أمر الشغل غير موجود' });
      return;
    }

    const existing = store.orders[idx];
    const nextProjectType =
      body.projectType !== undefined
        ? body.projectType.trim()
        : existing.projectType;
    const updated: WorkshopOrder = {
      ...existing,
      clientName:
        body.clientName !== undefined
          ? body.clientName.trim()
          : existing.clientName,
      clientPhone:
        body.clientPhone !== undefined
          ? body.clientPhone.trim()
          : existing.clientPhone,
      source: body.source ?? existing.source,
      profileType:
        body.profileType !== undefined
          ? normalizeProfileType(body.profileType, nextProjectType)
          : normalizeProfileType(existing.profileType, nextProjectType),
      profileSystem:
        body.profileSystem !== undefined
          ? body.profileSystem.trim() || undefined
          : existing.profileSystem,
      projectType: nextProjectType,
      dimensionsNote:
        body.dimensionsNote !== undefined
          ? body.dimensionsNote.trim()
          : existing.dimensionsNote,
      stage: body.stage ?? existing.stage,
      activeToolId: body.activeToolId ?? existing.activeToolId,
      totalCost:
        body.totalCost !== undefined && Number.isFinite(Number(body.totalCost))
          ? Number(body.totalCost)
          : existing.totalCost,
      paidDeposit:
        body.paidDeposit !== undefined &&
        Number.isFinite(Number(body.paidDeposit))
          ? Number(body.paidDeposit)
          : existing.paidDeposit,
      updatedAt: new Date().toISOString(),
    };

    store.orders[idx] = updated;
    await saveStore(store);
    res.json({ order: updated });
  });

  app.delete('/api/orders/:id', requireAdmin, async (req: Request, res: Response) => {
    const { id } = req.params;
    const store = await loadStore();
    const before = store.orders.length;
    store.orders = store.orders.filter((o) => o.id !== id);
    if (store.orders.length === before) {
      res.status(404).json({ error: 'أمر الشغل غير موجود' });
      return;
    }
    await saveStore(store);
    res.json({ ok: true });
  });

  // --- Tool Iframe Embed Probe (Admin Protected) ---
  app.post('/api/tools/probe', requireAdmin, async (req: Request, res: Response) => {
    const { url } = req.body as { url?: string };
    if (!url || !url.startsWith('https://')) {
      res.status(400).json({ error: 'رابط غير صالح' });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(url, {
        method: 'HEAD',
        signal: controller.signal,
      });
      clearTimeout(timer);

      const xFrame = (
        response.headers.get('x-frame-options') || ''
      ).toLowerCase();
      const csp = (
        response.headers.get('content-security-policy') || ''
      ).toLowerCase();

      let embeddable = true;
      let reason: string | undefined;

      if (xFrame.includes('deny') || xFrame.includes('sameorigin')) {
        embeddable = false;
        reason = `X-Frame-Options: ${xFrame}`;
      } else if (csp.includes('frame-ancestors')) {
        const match = csp.match(/frame-ancestors\s+([^;]+)/);
        const directive = match ? match[1].trim() : '';
        if (directive && !directive.includes('*')) {
          embeddable = false;
          reason = 'CSP frame-ancestors restricts embedding';
        }
      }

      res.json({
        url,
        reachable: response.ok || response.status < 500,
        embeddable,
        reason,
      });
    } catch {
      res.json({
        url,
        reachable: false,
        embeddable: true,
        reason: 'تعذر الفحص السريع، سيتم محاولة الفتح داخل الإطار',
      });
    }
  });

  // --- Facebook Page & Messenger Integration ---
  app.get('/api/facebook/status', (req: Request, res: Response) => {
    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;

    res.json({
      pageId: FB_PAGE_ID,
      pageUrl: FB_PAGE_URL,
      webhookUrl: `${baseUrl}/api/facebook/webhook`,
      graphApiConfigured: Boolean(resolveFacebookAccessToken()),
      verifyTokenConfigured: Boolean(resolveEnvPassword(process.env.FB_VERIFY_TOKEN)),
      persistentDbConfigured: PERSISTENT_DB_CONFIGURED,
    });
  });

  // Meta Webhook Verification Endpoint
  app.get('/api/facebook/webhook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === FB_VERIFY_TOKEN) {
      res.status(200).send(String(challenge || ''));
      return;
    }
    res.sendStatus(403);
  });

  // Meta Webhook Event Receiver
  app.post('/api/facebook/webhook', async (req: Request, res: Response) => {
    const body = req.body as {
      object?: string;
      entry?: Array<{
        id?: string;
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          timestamp?: number;
          message?: { mid?: string; text?: string; is_echo?: boolean };
        }>;
      }>;
    };

    if (body.object !== 'page') {
      res.sendStatus(404);
      return;
    }

    const store = await loadStore();
    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';

    for (const entry of body.entry || []) {
      for (const event of entry.messaging || []) {
        const senderId = event.sender?.id;
        const messageText = event.message?.text;
        if (!senderId || !messageText || event.message?.is_echo) continue;

        const msgTime = event.timestamp
          ? new Date(event.timestamp).toISOString()
          : new Date().toISOString();

        let inquiry = store.inquiries.find((i) => i.psid === senderId);
        if (!inquiry) {
          const senderName = accessToken
            ? await fetchFacebookSenderName(senderId, accessToken)
            : `عميل فيسبوك (${senderId.slice(-4)})`;

          inquiry = {
            id: createId('inq'),
            psid: senderId,
            customerName: senderName,
            projectInterest: 'استفسار من ماسنجر فيسبوك',
            status: 'new',
            sourceType: 'webhook',
            messages: [],
            createdAt: msgTime,
            updatedAt: msgTime,
          };
          store.inquiries.unshift(inquiry);
        }

        const msgId = event.message?.mid || createId('msg');
        if (!inquiry.messages.some((m) => m.id === msgId)) {
          inquiry.messages.push({
            id: msgId,
            sender: 'customer',
            text: messageText,
            timestamp: msgTime,
          });
          inquiry.status =
            inquiry.status === 'converted' ? 'converted' : 'new';
          inquiry.updatedAt = msgTime;
        }
      }
    }

    await saveStore(store);
    res.status(200).send('EVENT_RECEIVED');
  });

  // Fetch & Sync Conversations (Admin Protected)
  app.get('/api/facebook/conversations', requireAdmin, async (_req: Request, res: Response) => {
    const store = await loadStore();
    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';
    let graphSyncError: string | null = null;
    let graphSyncErrorInfo: FacebookSyncErrorInfo | null = null;

    if (accessToken) {
      try {
        const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(
          FB_PAGE_ID
        )}/conversations?fields=id,updated_time,participants,messages.limit(20){id,message,from,created_time,attachments{mime_type,name}}&limit=25&access_token=${encodeURIComponent(
          accessToken
        )}`;
        const apiRes = await fetch(url);
        const payload = (await apiRes.json()) as {
          data?: Array<{
            id: string;
            updated_time: string;
            participants?: { data?: Array<{ id: string; name?: string }> };
            messages?: {
              data?: Array<{
                id: string;
                message?: string;
                from?: { id: string; name?: string };
                created_time: string;
                attachments?: {
                  data?: Array<{ mime_type?: string; name?: string }>;
                };
              }>;
            };
          }>;
          error?: { message?: string; code?: number; error_subcode?: number };
        };

        if (!apiRes.ok || payload.error) {
          graphSyncErrorInfo = classifyMetaGraphError(payload.error);
          graphSyncError = graphSyncErrorInfo.message;
        } else if (Array.isArray(payload.data)) {
          for (const conv of payload.data) {
            const customerParticipant = conv.participants?.data?.find(
              (p) => p.id !== FB_PAGE_ID
            );
            const psid = customerParticipant?.id;
            const customerName =
              customerParticipant?.name ||
              (psid ? `عميل فيسبوك (${psid.slice(-4)})` : 'عميل فيسبوك');

            const mappedMessages: FacebookMessage[] = (
              conv.messages?.data || []
            )
              .map((m) => {
                const text = (m.message || '').trim();
                const attCount = m.attachments?.data?.length || 0;
                const firstAtt = m.attachments?.data?.[0];
                const fallbackAttLabel =
                  attCount > 0
                    ? firstAtt?.mime_type?.startsWith('image/')
                      ? '[صورة مرسلة عبر ماسنجر]'
                      : firstAtt?.name
                      ? `[مرفق: ${firstAtt.name}]`
                      : '[مرفق مرسل عبر ماسنجر]'
                    : '';
                const resolvedText = text || fallbackAttLabel;
                if (!resolvedText) return null;
                return {
                  id: m.id,
                  sender: (m.from?.id === FB_PAGE_ID ? 'page' : 'customer') as
                    | 'page'
                    | 'customer',
                  text: resolvedText,
                  timestamp: m.created_time,
                };
              })
              .filter((m): m is FacebookMessage => m !== null)
              .sort(
                (a, b) =>
                  new Date(a.timestamp).getTime() -
                  new Date(b.timestamp).getTime()
              );

            const existingIdx = store.inquiries.findIndex(
              (inq) =>
                inq.conversationId === conv.id ||
                (psid !== undefined && inq.psid === psid)
            );

            if (existingIdx !== -1) {
              const existing = store.inquiries[existingIdx];
              existing.conversationId = conv.id;
              if (customerParticipant?.name) {
                existing.customerName = customerParticipant.name;
              }
              for (const msg of mappedMessages) {
                if (!existing.messages.some((m) => m.id === msg.id)) {
                  existing.messages.push(msg);
                }
              }
              existing.messages.sort(
                (a, b) =>
                  new Date(a.timestamp).getTime() -
                  new Date(b.timestamp).getTime()
              );
              existing.updatedAt = conv.updated_time || existing.updatedAt;
            } else {
              store.inquiries.unshift({
                id: createId('inq'),
                psid,
                conversationId: conv.id,
                customerName,
                projectInterest: 'محادثة صفحة فيسبوك',
                status: 'new',
                sourceType: 'graph_api',
                messages: mappedMessages,
                createdAt:
                  mappedMessages[0]?.timestamp || conv.updated_time,
                updatedAt: conv.updated_time,
              });
            }
          }
          await saveStore(store);
        }
      } catch (err) {
        const rawMessage =
          err instanceof Error ? err.message : 'خطأ في الاتصال بخوادم فيسبوك';
        graphSyncErrorInfo = {
          code: 'network_error',
          message: 'تعذر الاتصال بخوادم Meta Graph API حالياً، يرجى المحاولة بعد لحظات.',
          rawMessage,
        };
        graphSyncError = graphSyncErrorInfo.message;
      }
    }

    const sorted = [...store.inquiries].sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );

    res.json({
      inquiries: sorted,
      graphApiConfigured: Boolean(accessToken),
      graphSyncError,
      graphSyncErrorInfo,
    });
  });

  // Live Meta Business Page Overview & Recent Posts (Admin Protected)
  app.get('/api/facebook/meta-overview', requireAdmin, async (_req: Request, res: Response) => {
    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';

    if (!accessToken) {
      res.json({
        connected: false,
        pageId: FB_PAGE_ID,
        page: null,
        posts: [],
        error:
          'لم يتم ضبط رمز الوصول FB_PAGE_ACCESS_TOKEN على الخادم بعد. يمكنك الفتح المباشر لـ Meta Business Suite أدناه.',
      });
      return;
    }

    try {
      const pageUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(
        FB_PAGE_ID
      )}?fields=id,name,category,about,fan_count,followers_count,link,picture.type(large)&access_token=${encodeURIComponent(
        accessToken
      )}`;

      const pageRes = await fetch(pageUrl);
      const pagePayload = (await pageRes.json()) as {
        id?: string;
        name?: string;
        category?: string;
        about?: string;
        fan_count?: number;
        followers_count?: number;
        link?: string;
        picture?: { data?: { url?: string } };
        error?: { message?: string; code?: number; error_subcode?: number };
      };

      type RawMetaPost = {
        id: string;
        message?: string;
        story?: string;
        created_time?: string;
        permalink_url?: string;
        full_picture?: string;
        shares?: { count?: number };
        likes?: { summary?: { total_count?: number } };
        comments?: { summary?: { total_count?: number } };
      };

      const safeUrl = (val?: string): string | undefined =>
        typeof val === 'string' && /^https?:\/\//i.test(val) ? val : undefined;

      if (!pageRes.ok || pagePayload.error) {
        const errInfo = classifyMetaGraphError(pagePayload.error);
        res.json({
          connected: false,
          pageId: FB_PAGE_ID,
          page: null,
          posts: [],
          error: errInfo.message,
        });
        return;
      }

      // Cascade through Page posts endpoints & field sets so tokens with pages_read_engagement
      // (without pages_read_user_content) still display recent page posts cleanly.
      const postAttempts: Array<{ edge: string; fields: string; hasEngagement: boolean }> = [
        {
          edge: 'published_posts',
          fields:
            'id,message,story,created_time,permalink_url,full_picture,shares,likes.summary(true),comments.summary(true)',
          hasEngagement: true,
        },
        {
          edge: 'published_posts',
          fields: 'id,message,story,created_time,permalink_url,full_picture',
          hasEngagement: false,
        },
        {
          edge: 'feed',
          fields: 'id,message,story,created_time,permalink_url,full_picture',
          hasEngagement: false,
        },
      ];

      let rawPosts: RawMetaPost[] | null = null;
      let hasEngagementStats = false;
      let lastPostsErrorObj: { message?: string; code?: number; error_subcode?: number } | undefined;

      for (const attempt of postAttempts) {
        const attemptUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(
          FB_PAGE_ID
        )}/${attempt.edge}?fields=${encodeURIComponent(
          attempt.fields
        )}&limit=8&access_token=${encodeURIComponent(accessToken)}`;
        const attemptRes = await fetch(attemptUrl);
        const attemptJson = (await attemptRes.json()) as {
          data?: RawMetaPost[];
          error?: { message?: string; code?: number; error_subcode?: number };
        };
        if (attemptRes.ok && !attemptJson.error && Array.isArray(attemptJson.data)) {
          rawPosts = attemptJson.data;
          hasEngagementStats = attempt.hasEngagement;
          lastPostsErrorObj = undefined;
          break;
        }
        lastPostsErrorObj = attemptJson.error;
      }

      let postsError: string | null = null;
      if (!rawPosts && lastPostsErrorObj) {
        const rawMsg = (lastPostsErrorObj.message || '').trim();
        const errCode = lastPostsErrorObj.code;
        if (
          errCode === 190 ||
          /session has been invalidated|error validating access token/i.test(rawMsg)
        ) {
          postsError =
            'انتهت صلاحية رمز الوصول (FB_PAGE_ACCESS_TOKEN)، يرجى إنشاء رمز جديد من إعدادات مستخدم النظام في Meta Business.';
        } else if (
          errCode === 10 ||
          errCode === 200 ||
          errCode === 294 ||
          /permission|pages_read_engagement|pages_read_user_content/i.test(rawMsg)
        ) {
          postsError =
            'عرض المنشورات داخل اللوحة يتطلب تفعيل صلاحية pages_read_engagement (و pages_read_user_content للتفاعل) عند إنشاء رمز الوصول من مستخدم النظام في Meta Business. يمكنك متابعة وإدارة جميع المنشورات مباشرة من زر «المحتوى والمنشورات» أعلاه.';
        } else {
          postsError =
            rawMsg || 'تعذر جلب منشورات الصفحة حالياً من Meta Graph API.';
        }
      }

      const posts = Array.isArray(rawPosts)
        ? rawPosts.map((p) => ({
            id: p.id,
            message: (p.message || p.story || '').trim(),
            createdTime: p.created_time || '',
            permalinkUrl: safeUrl(p.permalink_url),
            fullPicture: safeUrl(p.full_picture),
            likesCount: hasEngagementStats
              ? p.likes?.summary?.total_count ?? 0
              : null,
            commentsCount: hasEngagementStats
              ? p.comments?.summary?.total_count ?? 0
              : null,
            sharesCount: hasEngagementStats ? p.shares?.count ?? 0 : null,
          }))
        : [];

      res.json({
        connected: true,
        pageId: pagePayload.id || FB_PAGE_ID,
        page: {
          id: pagePayload.id || FB_PAGE_ID,
          name: pagePayload.name || 'صفحة ماجدتال',
          category: pagePayload.category || '',
          about: pagePayload.about || '',
          fanCount:
            typeof pagePayload.fan_count === 'number'
              ? pagePayload.fan_count
              : null,
          followersCount:
            typeof pagePayload.followers_count === 'number'
              ? pagePayload.followers_count
              : null,
          link: safeUrl(pagePayload.link) || FB_PAGE_URL,
          pictureUrl: safeUrl(pagePayload.picture?.data?.url),
        },
        posts,
        postsError,
        error: null,
      });
    } catch {
      res.json({
        connected: false,
        pageId: FB_PAGE_ID,
        page: null,
        posts: [],
        error: 'تعذر الاتصال بخوادم Meta Graph API حالياً، حاول مرة أخرى بعد لحظات.',
      });
    }
  });

  // Publish New Post to Facebook Page (Admin Protected)
  app.post('/api/facebook/posts', requireAdmin, async (req: Request, res: Response) => {
    if (!checkRateLimit(req, 'fb_post', 10, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'تم تجاوز حد النشر المؤقت، يرجى الانتظار عدة دقائق.',
      });
      return;
    }

    const body = req.body as { message?: string; link?: string };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const link = typeof body.link === 'string' ? body.link.trim() : '';

    if (!message || message.length > 2000) {
      res.status(400).json({
        error: 'يرجى كتابة نص المنشور (بحد أقصى 2000 حرف).',
      });
      return;
    }
    if (link && (!/^https?:\/\/\S+$/i.test(link) || link.length > 500)) {
      res.status(400).json({
        error: 'الرابط المرفق غير صالح (يجب أن يبدأ بـ https://).',
      });
      return;
    }

    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';
    if (!accessToken) {
      res.status(400).json({
        error: 'رمز الوصول FB_PAGE_ACCESS_TOKEN غير مفعّل على الخادم.',
      });
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set('message', message);
      if (link) params.set('link', link);
      params.set('access_token', accessToken);

      const postRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(FB_PAGE_ID)}/feed`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        }
      );

      const payload = (await postRes.json()) as {
        id?: string;
        error?: { message?: string; code?: number; error_subcode?: number };
      };

      if (!postRes.ok || payload.error || !payload.id) {
        const errInfo = classifyMetaGraphError(payload.error);
        const permissionHint =
          errInfo.code === 'permission_error'
            ? 'يتطلب النشر المباشر تفعيل صلاحية pages_manage_posts على رمز الوصول في Meta Business، أو يمكنك النشر مباشرة عبر زر «فتح Meta Business Suite».'
            : errInfo.message;
        res.status(400).json({ error: permissionHint });
        return;
      }

      res.status(201).json({ ok: true, id: payload.id });
    } catch {
      res.status(502).json({
        error: 'تعذر الاتصال بخوادم Meta لنشر المنشور حالياً.',
      });
    }
  });

  // Fetch Comments for a Specific Facebook Page Post (Admin Protected)
  app.get('/api/facebook/posts/:postId/comments', requireAdmin, async (req: Request, res: Response) => {
    const postId = String(req.params.postId || '').trim();
    if (!/^[0-9_]{5,80}$/.test(postId)) {
      res.status(400).json({ error: 'معرّف المنشور غير صالح.' });
      return;
    }

    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';
    if (!accessToken) {
      res.status(400).json({
        error: 'رمز الوصول FB_PAGE_ACCESS_TOKEN غير مفعّل على الخادم.',
      });
      return;
    }

    try {
      const commentsUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(
        postId
      )}/comments?fields=id,message,created_time,from{id,name},like_count,comment_count&order=reverse_chronological&limit=25&access_token=${encodeURIComponent(
        accessToken
      )}`;
      const apiRes = await fetch(commentsUrl);
      const payload = (await apiRes.json()) as {
        data?: Array<{
          id: string;
          message?: string;
          created_time?: string;
          from?: { id?: string; name?: string };
          like_count?: number;
          comment_count?: number;
        }>;
        error?: { message?: string; code?: number; error_subcode?: number };
      };

      if (!apiRes.ok || payload.error) {
        const rawMsg = (payload.error?.message || '').trim();
        const code = payload.error?.code;
        if (code === 190) {
          res.status(400).json({
            error:
              'انتهت صلاحية رمز الوصول (FB_PAGE_ACCESS_TOKEN)، يرجى إنشاء رمز جديد من Meta Business.',
          });
          return;
        }
        res.status(400).json({
          error:
            code === 10 || code === 200 || code === 294 || /permission/i.test(rawMsg)
              ? 'قراءة تعليقات المنشورات تتطلب تفعيل صلاحية pages_read_user_content (و pages_manage_engagement للرد) على رمز مستخدم النظام في Meta Business.'
              : rawMsg || 'تعذر جلب التعليقات حالياً.',
        });
        return;
      }

      const comments = Array.isArray(payload.data)
        ? payload.data.map((c) => ({
            id: c.id,
            postId,
            authorId: c.from?.id,
            authorName: c.from?.name || 'متابع الصفحة',
            message: (c.message || '').trim(),
            createdTime: c.created_time || '',
            likeCount: typeof c.like_count === 'number' ? c.like_count : 0,
            commentCount: typeof c.comment_count === 'number' ? c.comment_count : 0,
          }))
        : [];

      res.json({ comments });
    } catch {
      res.status(502).json({
        error: 'تعذر الاتصال بخوادم Meta لجلب التعليقات حالياً.',
      });
    }
  });

  // Reply to a Facebook Post Comment (Admin Protected)
  app.post('/api/facebook/comments/:commentId/reply', requireAdmin, async (req: Request, res: Response) => {
    if (!checkRateLimit(req, 'fb_comment_reply', 25, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'تم تجاوز الحد المؤقت للرد على التعليقات، يرجى الانتظار قليلاً.',
      });
      return;
    }

    const commentId = String(req.params.commentId || '').trim();
    if (!/^[0-9_]{5,80}$/.test(commentId)) {
      res.status(400).json({ error: 'معرّف التعليق غير صالح.' });
      return;
    }

    const body = req.body as { message?: string };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > 1000) {
      res.status(400).json({
        error: 'يرجى كتابة نص الرد على التعليق (بحد أقصى 1000 حرف).',
      });
      return;
    }

    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';
    if (!accessToken) {
      res.status(400).json({
        error: 'رمز الوصول FB_PAGE_ACCESS_TOKEN غير مفعّل على الخادم.',
      });
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set('message', message);
      params.set('access_token', accessToken);

      const replyRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(commentId)}/comments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        }
      );

      const payload = (await replyRes.json()) as {
        id?: string;
        error?: { message?: string; code?: number; error_subcode?: number };
      };

      if (!replyRes.ok || payload.error || !payload.id) {
        const rawMsg = (payload.error?.message || '').trim();
        const code = payload.error?.code;
        res.status(400).json({
          error:
            code === 10 || code === 200 || code === 294 || /permission/i.test(rawMsg)
              ? 'الرد المباشر على التعليقات يتطلب تفعيل صلاحية pages_manage_engagement على رمز الوصول في Meta Business.'
              : rawMsg || 'تعذر إرسال الرد على التعليق حالياً.',
        });
        return;
      }

      res.status(201).json({ ok: true, id: payload.id });
    } catch {
      res.status(502).json({
        error: 'تعذر الاتصال بخوادم Meta لإرسال الرد على التعليق.',
      });
    }
  });

  // Public Non-PII Quote Status Tracking
  app.get('/api/quotes/track', async (req: Request, res: Response) => {
    const rawCode = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
    if (!rawCode || rawCode.length < 4) {
      res.status(400).json({ error: 'يرجى إدخال رقم متابعة صحيح (مثال: MT-1001)' });
      return;
    }

    const store = await loadStore();
    const inquiry = store.inquiries.find(
      (i) => (i.referenceCode || '').toUpperCase() === rawCode
    );

    if (!inquiry) {
      res.status(404).json({ error: 'لم يتم العثور على طلب بهذا الرقم المرجعي.' });
      return;
    }

    const linkedOrder = inquiry.linkedOrderId
      ? store.orders.find((o) => o.id === inquiry.linkedOrderId)
      : undefined;

    const statusLabel =
      inquiry.status === 'converted'
        ? 'تم التحويل لأمر شغل بالورشة'
        : inquiry.status === 'replied'
        ? 'تمت مراجعة الطلب والرد'
        : 'تم الاستلام وقيد المراجعة';

    const resolvedProfileType =
      linkedOrder?.profileType ||
      normalizeProfileType(inquiry.profileType, inquiry.projectInterest);

    res.json({
      tracking: {
        referenceCode: inquiry.referenceCode,
        profileTypeLabel: PROFILE_LABELS[resolvedProfileType],
        profileSystem: linkedOrder?.profileSystem || inquiry.profileSystem,
        projectInterest: inquiry.projectInterest,
        status: inquiry.status,
        statusLabel,
        linkedOrderCode: linkedOrder?.code,
        linkedOrderStageLabel: linkedOrder ? STAGE_LABELS[linkedOrder.stage] : undefined,
        createdAt: inquiry.createdAt,
        updatedAt: inquiry.updatedAt,
      },
    });
  });

  // Public Quote / Customer Inquiry Submission (also used by Admin Manual Add)
  app.post('/api/facebook/inquiries', async (req: Request, res: Response) => {
    const store = await loadStore();
    if (!isAdminAuthenticated(req, store) && !checkRateLimit(req, 'quote', 12, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'تم إرسال عدة طلبات مؤخراً، يرجى الانتظار قليلاً قبل إعادة المحاولة.',
      });
      return;
    }

    const body = req.body as {
      customerName?: string;
      customerPhone?: string;
      profileType?: ProfileCategory;
      profileSystem?: string;
      projectInterest?: string;
      initialMessage?: string;
      attachmentName?: string;
      attachmentDataUrl?: string;
    };

    if (!body.customerName || !body.customerName.trim()) {
      res.status(400).json({ error: 'اسم العميل مطلوب' });
      return;
    }

    const hasValidAttachment =
      typeof body.attachmentDataUrl === 'string' &&
      body.attachmentDataUrl.startsWith('data:image/') &&
      body.attachmentDataUrl.length <= 5 * 1024 * 1024;

    if ((!body.initialMessage || !body.initialMessage.trim()) && !hasValidAttachment) {
      res.status(400).json({ error: 'نص رسالة العميل أو صورة المقاسات مطلوب' });
      return;
    }

    const now = new Date().toISOString();
    const quoteSeq = store.nextQuoteSeq || 1001;
    store.nextQuoteSeq = quoteSeq + 1;
    const referenceCode = `MT-${quoteSeq}`;
    const profileType = normalizeProfileType(
      body.profileType,
      `${body.projectInterest || ''} ${body.initialMessage || ''}`
    );

    const inquiry: FacebookInquiry = {
      id: createId('inq'),
      referenceCode,
      customerName: body.customerName.trim(),
      customerPhone: (body.customerPhone || '').trim(),
      profileType,
      ...(typeof body.profileSystem === 'string' && body.profileSystem.trim()
        ? { profileSystem: body.profileSystem.trim() }
        : {}),
      projectInterest: (
        body.projectInterest || 'استفسار ألومنيوم / UPVC / مطبخ'
      ).trim(),
      status: 'new',
      sourceType: 'manual',
      messages: [
        {
          id: createId('msg'),
          sender: 'customer',
          text: (body.initialMessage || '').trim() || 'مرفق صورة للمقاسات والتفاصيل',
          timestamp: now,
          ...(hasValidAttachment
            ? {
                attachmentName: (body.attachmentName || 'صورة المقاسات').trim(),
                attachmentDataUrl: body.attachmentDataUrl,
              }
            : {}),
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    store.inquiries.unshift(inquiry);
    await saveStore(store);
    res.status(201).json({
      inquiry: {
        id: inquiry.id,
        referenceCode: inquiry.referenceCode,
        customerName: inquiry.customerName,
        profileType: inquiry.profileType,
        profileSystem: inquiry.profileSystem,
        projectInterest: inquiry.projectInterest,
        status: inquiry.status,
        createdAt: inquiry.createdAt,
        updatedAt: inquiry.updatedAt,
        messages: inquiry.messages,
        sourceType: inquiry.sourceType,
      },
    });
  });

  // Reply to a Facebook conversation (Admin Protected)
  app.post('/api/facebook/reply', requireAdmin, async (req: Request, res: Response) => {
    const { inquiryId, text } = req.body as {
      inquiryId?: string;
      text?: string;
    };
    if (!inquiryId || !text || !text.trim()) {
      res.status(400).json({ error: 'نص الرد مطلوب' });
      return;
    }

    const store = await loadStore();
    const idx = store.inquiries.findIndex((i) => i.id === inquiryId);
    if (idx === -1) {
      res.status(404).json({ error: 'المحادثة غير موجودة' });
      return;
    }

    const inquiry = store.inquiries[idx];
    const rawAccessToken = resolveFacebookAccessToken();
    const accessToken = rawAccessToken
      ? await resolveEffectivePageAccessToken(rawAccessToken)
      : '';
    let sentViaGraphApi = false;
    let graphWarning: string | undefined;
    let graphWarningDetail: string | undefined;
    let graphWarningCode: FacebookSyncErrorInfo['code'] | undefined;

    if (accessToken && inquiry.psid) {
      const sendEndpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(
        FB_PAGE_ID
      )}/messages?access_token=${encodeURIComponent(accessToken)}`;

      const postMessengerMessage = async (
        payloadBody: Record<string, unknown>
      ) => {
        const sendRes = await fetch(sendEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payloadBody),
        });
        const sendPayload = (await sendRes.json()) as {
          error?: { message?: string; code?: number; error_subcode?: number };
        };
        return { ok: sendRes.ok && !sendPayload.error, error: sendPayload.error };
      };

      try {
        let attempt = await postMessengerMessage({
          messaging_type: 'RESPONSE',
          recipient: { id: inquiry.psid },
          message: { text: text.trim() },
        });

        // If outside the standard 24-hour window, try HUMAN_AGENT tag (7-day window if enabled)
        if (
          !attempt.ok &&
          (attempt.error?.error_subcode === 2018278 ||
            attempt.error?.error_subcode === 2018065)
        ) {
          const retry = await postMessengerMessage({
            messaging_type: 'MESSAGE_TAG',
            tag: 'HUMAN_AGENT',
            recipient: { id: inquiry.psid },
            message: { text: text.trim() },
          });
          if (retry.ok) {
            attempt = retry;
          }
        }

        if (attempt.ok) {
          sentViaGraphApi = true;
        } else {
          const classified = classifyMetaGraphError(attempt.error);
          graphWarning = `تم حفظ الرد محلياً، لكن تعذر إرساله على ماسنجر: ${classified.message}`;
          graphWarningCode = classified.code;
          if (classified.rawMessage) {
            const codePrefix = classified.fbCode
              ? `[Code ${classified.fbCode}${
                  classified.fbSubcode ? ` / Subcode ${classified.fbSubcode}` : ''
                }] `
              : '';
            graphWarningDetail = `${codePrefix}${classified.rawMessage}`;
          }
        }
      } catch {
        graphWarning = 'تم حفظ الرد محلياً وتعذر الاتصال بـ Meta Graph API';
        graphWarningCode = 'network_error';
      }
    }

    const now = new Date().toISOString();
    inquiry.messages.push({
      id: createId('msg'),
      sender: 'page',
      text: text.trim(),
      timestamp: now,
    });
    if (inquiry.status === 'new') {
      inquiry.status = 'replied';
    }
    inquiry.updatedAt = now;

    store.inquiries[idx] = inquiry;
    await saveStore(store);
    res.json({
      inquiry,
      sentViaGraphApi,
      graphWarning,
      graphWarningDetail,
      graphWarningCode,
    });
  });

  app.delete('/api/facebook/inquiries/:id', requireAdmin, async (req: Request, res: Response) => {
    const { id } = req.params;
    const store = await loadStore();
    const before = store.inquiries.length;
    store.inquiries = store.inquiries.filter((i) => i.id !== id);
    if (store.inquiries.length === before) {
      res.status(404).json({ error: 'المحادثة غير موجودة' });
      return;
    }
    await saveStore(store);
    res.json({ ok: true });
  });

  return app;
}
