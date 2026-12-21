import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import type {
  AuditVerdict,
  AutopilotConfig,
  AutopilotQualityFilter,
  AutopilotRegion,
  BusinessLead,
  GroundedLink,
  SearchSource,
  SiteTechnicalSignals,
  WebsiteAudit,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'leads.json');
const AUTOPILOT_FILE = path.join(DATA_DIR, 'autopilot.json');

const OVERPASS_ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const OSM_USER_AGENT = 'LeadRadar/1.0 (local business lead research; contact: app owner)';
const DUCKDUCKGO_HTML_URL = 'https://html.duckduckgo.com/html/';
const DUCKDUCKGO_LITE_URL = 'https://lite.duckduckgo.com/lite/';
const LYZEM_SEARCH_URL = 'https://lyzem.com/search';

const DEFAULT_AUTOPILOT: AutopilotConfig = {
  enabled: false,
  intervalMinutes: 5,
  region: 'world',
  customCities: '',
  niches: 'стоматологии, автосервисы, юридические услуги, ремонт квартир, салоны красоты',
  qualityFilter: 'weak_only',
  autoEnrich: true,
  visitedCities: [],
  isRunning: false,
};

interface CityTarget {
  city: string;
  country: string;
  regionCode: string;
}

const REGION_ALLOWED_COUNTRIES: Record<
  Exclude<AutopilotRegion, 'world' | 'custom'>,
  Set<string>
> = {
  cis: new Set(['RU', 'KZ', 'AM', 'TJ', 'UZ', 'BY', 'KG', 'AZ', 'MD']),
  europe: new Set([
    'PT', 'ES', 'DE', 'PL', 'CZ', 'AT', 'NL', 'IT', 'HU', 'RS',
    'LV', 'EE', 'LT', 'BG', 'GR', 'FR', 'GB', 'CH', 'SK', 'RO', 'HR',
  ]),
  americas: new Set(['US', 'CA', 'MX', 'BR', 'AR', 'CO', 'CL', 'PE']),
};

const REGION_CITY_PROFILES: Record<Exclude<AutopilotRegion, 'custom'>, CityTarget[]> = {
  cis: [
    { city: 'Алматы', country: 'Казахстан', regionCode: 'KZ' },
    { city: 'Астана', country: 'Казахстан', regionCode: 'KZ' },
    { city: 'Шымкент', country: 'Казахстан', regionCode: 'KZ' },
    { city: 'Караганда', country: 'Казахстан', regionCode: 'KZ' },
    { city: 'Москва', country: 'Россия', regionCode: 'RU' },
    { city: 'Санкт-Петербург', country: 'Россия', regionCode: 'RU' },
    { city: 'Казань', country: 'Россия', regionCode: 'RU' },
    { city: 'Екатеринбург', country: 'Россия', regionCode: 'RU' },
    { city: 'Новосибирск', country: 'Россия', regionCode: 'RU' },
    { city: 'Краснодар', country: 'Россия', regionCode: 'RU' },
    { city: 'Ереван', country: 'Армения', regionCode: 'AM' },
    { city: 'Гюмри', country: 'Армения', regionCode: 'AM' },
    { city: 'Душанбе', country: 'Таджикистан', regionCode: 'TJ' },
    { city: 'Худжанд', country: 'Таджикистан', regionCode: 'TJ' },
    { city: 'Ташкент', country: 'Узбекистан', regionCode: 'UZ' },
    { city: 'Самарканд', country: 'Узбекистан', regionCode: 'UZ' },
    { city: 'Минск', country: 'Беларусь', regionCode: 'BY' },
    { city: 'Гомель', country: 'Беларусь', regionCode: 'BY' },
    { city: 'Бишкек', country: 'Кыргызстан', regionCode: 'KG' },
    { city: 'Ош', country: 'Кыргызстан', regionCode: 'KG' },
    { city: 'Баку', country: 'Азербайджан', regionCode: 'AZ' },
    { city: 'Кишинёв', country: 'Молдова', regionCode: 'MD' },
  ],
  europe: [
    { city: 'Лиссабон', country: 'Португалия', regionCode: 'PT' },
    { city: 'Порту', country: 'Португалия', regionCode: 'PT' },
    { city: 'Барселона', country: 'Испания', regionCode: 'ES' },
    { city: 'Мадрид', country: 'Испания', regionCode: 'ES' },
    { city: 'Валенсия', country: 'Испания', regionCode: 'ES' },
    { city: 'Берлин', country: 'Германия', regionCode: 'DE' },
    { city: 'Мюнхен', country: 'Германия', regionCode: 'DE' },
    { city: 'Варшава', country: 'Польша', regionCode: 'PL' },
    { city: 'Краков', country: 'Польша', regionCode: 'PL' },
    { city: 'Прага', country: 'Чехия', regionCode: 'CZ' },
    { city: 'Вена', country: 'Австрия', regionCode: 'AT' },
    { city: 'Амстердам', country: 'Нидерланды', regionCode: 'NL' },
    { city: 'Милан', country: 'Италия', regionCode: 'IT' },
    { city: 'Будапешт', country: 'Венгрия', regionCode: 'HU' },
    { city: 'Белград', country: 'Сербия', regionCode: 'RS' },
    { city: 'Рига', country: 'Латвия', regionCode: 'LV' },
    { city: 'Таллин', country: 'Эстония', regionCode: 'EE' },
    { city: 'София', country: 'Болгария', regionCode: 'BG' },
  ],
  americas: [
    { city: 'Нью-Йорк', country: 'США', regionCode: 'US' },
    { city: 'Майами', country: 'США', regionCode: 'US' },
    { city: 'Остин', country: 'США', regionCode: 'US' },
    { city: 'Лос-Анджелес', country: 'США', regionCode: 'US' },
    { city: 'Чикаго', country: 'США', regionCode: 'US' },
    { city: 'Денвер', country: 'США', regionCode: 'US' },
    { city: 'Сиэтл', country: 'США', regionCode: 'US' },
    { city: 'Торонто', country: 'Канада', regionCode: 'CA' },
    { city: 'Ванкувер', country: 'Канада', regionCode: 'CA' },
    { city: 'Монреаль', country: 'Канада', regionCode: 'CA' },
    { city: 'Мехико', country: 'Мексика', regionCode: 'MX' },
    { city: 'Сан-Паулу', country: 'Бразилия', regionCode: 'BR' },
    { city: 'Буэнос-Айрес', country: 'Аргентина', regionCode: 'AR' },
    { city: 'Богота', country: 'Колумбия', regionCode: 'CO' },
  ],
  world: [
    { city: 'Токио', country: 'Япония', regionCode: 'JP' },
    { city: 'Лондон', country: 'Великобритания', regionCode: 'GB' },
    { city: 'Дубай', country: 'ОАЭ', regionCode: 'AE' },
    { city: 'Стамбул', country: 'Турция', regionCode: 'TR' },
    { city: 'Берлин', country: 'Германия', regionCode: 'DE' },
    { city: 'Бангкок', country: 'Таиланд', regionCode: 'TH' },
    { city: 'Сеул', country: 'Южная Корея', regionCode: 'KR' },
    { city: 'Лиссабон', country: 'Португалия', regionCode: 'PT' },
    { city: 'Барселона', country: 'Испания', regionCode: 'ES' },
    { city: 'Торонто', country: 'Канада', regionCode: 'CA' },
    { city: 'Сингапур', country: 'Сингапур', regionCode: 'SG' },
    { city: 'Мехико', country: 'Мексика', regionCode: 'MX' },
    { city: 'Варшава', country: 'Польша', regionCode: 'PL' },
    { city: 'Прага', country: 'Чехия', regionCode: 'CZ' },
    { city: 'Алматы', country: 'Казахстан', regionCode: 'KZ' },
    { city: 'Белград', country: 'Сербия', regionCode: 'RS' },
    { city: 'Вена', country: 'Австрия', regionCode: 'AT' },
    { city: 'Милан', country: 'Италия', regionCode: 'IT' },
    { city: 'Остин', country: 'США', regionCode: 'US' },
    { city: 'Анталья', country: 'Турция', regionCode: 'TR' },
    { city: 'Ташкент', country: 'Узбекистан', regionCode: 'UZ' },
    { city: 'Ереван', country: 'Армения', regionCode: 'AM' },
    { city: 'Душанбе', country: 'Таджикистан', regionCode: 'TJ' },
  ],
};

const FALLBACK_NICHES = [
  'стоматологии',
  'автосервисы',
  'юридические услуги',
  'ремонт квартир',
  'салоны красоты',
  'ветеринарные клиники',
  'частные школы',
  'мебельные мастерские',
];

interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

function getLlmConfig(): LlmConfig | null {
  const baseUrlRaw = process.env.OPENAI_BASE_URL?.trim();
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.OPENAI_MODEL?.trim();
  if (!model) return null;
  if (!apiKey && !baseUrlRaw) return null;
  const baseUrl = (baseUrlRaw || 'https://api.openai.com/v1').replace(/\/+$/, '');
  return { baseUrl, apiKey: apiKey || '', model };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractRawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown error';
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function callLlmChat(
  llm: LlmConfig,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  timeoutMs = 45000
): Promise<string> {
  const res = await withTimeout(
    fetch(`${llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(llm.apiKey ? { Authorization: `Bearer ${llm.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: llm.model,
        messages,
        temperature: 0.35,
        stream: false,
      }),
    }),
    timeoutMs,
    'LLM API'
  );
  if (!res.ok) {
    const body = (await res.text()).slice(0, 400);
    throw new Error(`LLM API error (${res.status}): ${body}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{
      message?: { content?: string | Array<{ type?: string; text?: string }> };
    }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function isSafeHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSocialOrDirectoryOnlyUrl(rawUrl?: string): boolean {
  if (!rawUrl) return true;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host.includes('instagram.com') ||
      host.includes('facebook.com') ||
      host.includes('vk.com') ||
      host.includes('t.me') ||
      host.includes('telegram.me') ||
      host.includes('2gis.') ||
      host.includes('yandex.') ||
      host.includes('linktr.ee') ||
      host.includes('taplink.')
    );
  } catch {
    return false;
  }
}

function normalizeTelegram(handleOrUrl?: string | null): {
  telegramHandle?: string;
  telegramUrl?: string;
} {
  if (!handleOrUrl || typeof handleOrUrl !== 'string') return {};
  const cleaned = handleOrUrl.trim();
  if (!cleaned) return {};

  const urlMatch = cleaned.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_+/]{3,64})/i);
  if (urlMatch && urlMatch[1]) {
    const slug = urlMatch[1].replace(/\/+$/, '');
    const isInvite = slug.startsWith('+');
    return {
      telegramHandle: isInvite ? slug : `@${slug.replace(/^@/, '')}`,
      telegramUrl: `https://t.me/${slug}`,
    };
  }

  const handleMatch = cleaned.match(/^@?([a-zA-Z0-9_]{4,32})$/);
  if (handleMatch && handleMatch[1]) {
    return {
      telegramHandle: `@${handleMatch[1]}`,
      telegramUrl: `https://t.me/${handleMatch[1]}`,
    };
  }

  return {};
}

function createLeadId(): string {
  return `biz_${crypto.randomBytes(5).toString('hex')}`;
}

function mergeAndTrimLeads(
  incoming: BusinessLead[],
  existing: BusinessLead[],
  maxTotal = 250
): BusinessLead[] {
  const combined = [...incoming, ...existing];
  if (combined.length <= maxTotal) return combined;

  const kept: BusinessLead[] = [];
  let nonFavoriteSlots = Math.max(
    0,
    maxTotal - combined.filter((l) => Boolean(l.isFavorite)).length
  );

  for (const lead of combined) {
    if (lead.isFavorite) {
      kept.push(lead);
    } else if (nonFavoriteSlots > 0) {
      kept.push(lead);
      nonFavoriteSlots -= 1;
    }
  }
  return kept;
}

let writeQueue: Promise<void> = Promise.resolve();
let autopilotWriteQueue: Promise<void> = Promise.resolve();

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readLeads(): Promise<BusinessLead[]> {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    return Array.isArray(parsed) ? (parsed as BusinessLead[]) : [];
  } catch {
    return [];
  }
}

async function writeLeads(leads: BusinessLead[]): Promise<void> {
  const nextWrite = writeQueue.then(async () => {
    await ensureDataDir();
    await fs.writeFile(DATA_FILE, JSON.stringify(leads, null, 2), 'utf8');
  });
  writeQueue = nextWrite.catch(() => {});
  return nextWrite;
}

async function readAutopilot(): Promise<AutopilotConfig> {
  await ensureDataDir();
  try {
    const raw = await fs.readFile(AUTOPILOT_FILE, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as Partial<AutopilotConfig>;
    return {
      ...DEFAULT_AUTOPILOT,
      ...parsed,
      visitedCities: Array.isArray(parsed.visitedCities) ? parsed.visitedCities : [],
    };
  } catch {
    return { ...DEFAULT_AUTOPILOT };
  }
}

async function writeAutopilot(config: AutopilotConfig): Promise<void> {
  const nextWrite = autopilotWriteQueue.then(async () => {
    await ensureDataDir();
    await fs.writeFile(AUTOPILOT_FILE, JSON.stringify(config, null, 2), 'utf8');
  });
  autopilotWriteQueue = nextWrite.catch(() => {});
  return nextWrite;
}

const sseClients = new Set<express.Response>();

function broadcastEvent(event: string, payload: unknown): void {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

function extractJsonFromText<T>(text: string, fallback: T): T {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBracket = candidate.indexOf('[');
    const firstBrace = candidate.indexOf('{');
    let start = -1;
    let end = -1;
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      start = firstBracket;
      end = candidate.lastIndexOf(']');
    } else if (firstBrace !== -1) {
      start = firstBrace;
      end = candidate.lastIndexOf('}');
    }
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function matchesRegionAddressFallback(
  address: string | undefined,
  region?: AutopilotRegion
): boolean {
  if (!region || region === 'world' || region === 'custom') return true;
  if (!address) return true;
  const lower = address.toLowerCase();
  if (region === 'cis') {
    const blockedNonCis = [
      'турция', 'turkey', 'türkiye', 'istanbul', 'стамбул', 'antalya', 'анталья',
      'грузия', 'georgia', 'tbilisi', 'тбилиси', 'batumi', 'батуми',
      'португалия', 'portugal', 'lisboa', 'лиссабон', 'испания', 'spain',
      'германия', 'germany', 'сша', 'usa', 'united states', 'оаэ', 'uae', 'dubai',
    ];
    if (blockedNonCis.some((marker) => lower.includes(marker))) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// OpenStreetMap geocoding (Nominatim) + POI search (Overpass API)
// ---------------------------------------------------------------------------

interface GeoPlace {
  displayName: string;
  lat: number;
  lon: number;
  /** Nominatim order: [south, north, west, east] */
  boundingBox: [number, number, number, number];
  countryCode?: string;
  countryName?: string;
  city?: string;
}

const KNOWN_CITY_NAMES = Array.from(
  new Set(Object.values(REGION_CITY_PROFILES).flat().map((c) => c.city))
).sort((a, b) => b.length - a.length);

const geocodeCache = new Map<string, GeoPlace | null>();
let lastNominatimCallAt = 0;

async function nominatimSearch(query: string, limit = 1): Promise<GeoPlace[]> {
  const wait = Math.max(0, 1100 - (Date.now() - lastNominatimCallAt));
  if (wait > 0) await sleep(wait);
  lastNominatimCallAt = Date.now();

  const url = `${NOMINATIM_URL}?format=jsonv2&addressdetails=1&limit=${limit}&accept-language=ru&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': OSM_USER_AGENT,
      'Accept-Language': 'ru,en;q=0.8',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);

  const data = (await res.json()) as Array<{
    display_name?: string;
    lat?: string;
    lon?: string;
    boundingbox?: string[];
    address?: {
      country_code?: string;
      country?: string;
      city?: string;
      town?: string;
      village?: string;
      state?: string;
    };
  }>;

  const places: GeoPlace[] = [];
  for (const item of data) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    const bb = item.boundingbox?.map(Number);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      !bb ||
      bb.length !== 4 ||
      bb.some((n) => !Number.isFinite(n))
    ) {
      continue;
    }
    const addr = item.address || {};
    places.push({
      displayName: item.display_name || query,
      lat,
      lon,
      boundingBox: [bb[0], bb[1], bb[2], bb[3]] as [number, number, number, number],
      countryCode: addr.country_code?.toUpperCase(),
      countryName: addr.country,
      city: addr.city || addr.town || addr.village || addr.state,
    });
  }
  return places;
}

async function geocodeQuery(
  query: string,
  cityHint?: string
): Promise<{ geo: GeoPlace | null; matchedCity?: string; error?: string }> {
  const cacheKey = `q:${(cityHint?.trim() || query).toLowerCase()}`;
  if (geocodeCache.has(cacheKey)) {
    return { geo: geocodeCache.get(cacheKey) || null, matchedCity: cityHint };
  }

  const trimmedQuery = query.trim();
  const candidates: string[] = [];
  if (cityHint?.trim()) candidates.push(cityHint.trim());
  const lowerQuery = trimmedQuery.toLowerCase();
  const knownCity = KNOWN_CITY_NAMES.find((c) => lowerQuery.includes(c.toLowerCase()));
  if (knownCity) candidates.push(knownCity);

  const words = trimmedQuery.split(/[\s,]+/).filter(Boolean);
  const stopWords = new Set([
    'в', 'во', 'на', 'по', 'для', 'и', 'или', 'рядом', 'возле', 'около', 'у', 'с', 'метро', 'центр', 'центре', 'город', 'городе', 'рф', 'россия',
  ]);
  const matchedRuleKeywords = new Set(
    (OSM_CATEGORY_RULES.find((r) => r.keywords.some((k) => lowerQuery.includes(k)))?.keywords ?? []).flatMap((k) => k.toLowerCase().split(/\s+/))
  );
  const placeWords = words.filter((w) => {
    const lw = w.toLowerCase().replace(/[^0-9a-zа-яё-]/gi, '');
    return lw.length >= 2 && !stopWords.has(lw) && !matchedRuleKeywords.has(lw);
  });
  if (placeWords.length >= 2) candidates.push(placeWords.join(' '));
  if (placeWords.length >= 1) candidates.push(placeWords[placeWords.length - 1]);
  if (words.length >= 2) candidates.push(words.slice(-2).join(' '));
  if (words.length >= 1) candidates.push(words[words.length - 1]);
  candidates.push(trimmedQuery);

  let lastError: string | undefined;
  for (const candidate of Array.from(new Set(candidates))) {
    const key = `cand:${candidate.toLowerCase()}`;
    if (geocodeCache.has(key)) {
      const cached = geocodeCache.get(key);
      if (cached) {
        geocodeCache.set(cacheKey, cached);
        return { geo: cached, matchedCity: candidate };
      }
      continue;
    }
    try {
      const results = await nominatimSearch(candidate, 1);
      const geo = results[0] ?? null;
      geocodeCache.set(key, geo);
      if (geo) {
        geocodeCache.set(cacheKey, geo);
        return { geo, matchedCity: candidate };
      }
    } catch (err) {
      lastError = extractRawErrorMessage(err);
    }
  }
  geocodeCache.set(cacheKey, null);
  return { geo: null, error: lastError };
}

interface OsmCategoryRule {
  keywords: string[];
  label: string;
  /** Overpass tag filters, e.g. '["amenity"="dentist"]' */
  filters: string[];
}

const OSM_CATEGORY_RULES: OsmCategoryRule[] = [
  {
    keywords: ['стоматолог', 'дантист', 'зубн'],
    label: 'Стоматология',
    filters: ['["amenity"="dentist"]', '["healthcare"="dentist"]'],
  },
  {
    keywords: ['автосервис', 'авторемонт', 'автомастерск', 'детейлинг', 'шиномонтаж', 'автомойк', 'ремонт авто'],
    label: 'Автосервис',
    filters: [
      '["shop"="car_repair"]',
      '["shop"="car_wash"]',
      '["amenity"="car_wash"]',
      '["shop"="tyres"]',
    ],
  },
  {
    keywords: ['юрист', 'юридич', 'адвокат', 'нотариус', 'правов'],
    label: 'Юридические услуги',
    filters: ['["office"="lawyer"]', '["office"="notary"]'],
  },
  {
    keywords: ['ремонт квартир', 'дизайн интерьер', 'отделк', 'интерьер', 'строительств', 'ремонт дом'],
    label: 'Ремонт и дизайн интерьера',
    filters: [
      '["craft"="painter"]',
      '["craft"="tiler"]',
      '["craft"="plumber"]',
      '["craft"="builder"]',
      '["shop"="interior_decoration"]',
      '["office"="architect"]',
    ],
  },
  {
    keywords: ['салон красот', 'парикмахер', 'барбер', 'маникюр', 'ресниц', 'косметолог', 'спа-салон', 'спа центр'],
    label: 'Салоны красоты',
    filters: ['["shop"="beauty"]', '["shop"="hairdresser"]', '["leisure"="spa"]'],
  },
  {
    keywords: ['ветеринар', 'ветклиник'],
    label: 'Ветеринарные клиники',
    filters: ['["amenity"="veterinary"]'],
  },
  {
    keywords: ['медицин', 'клиник', 'поликлиник', 'больниц', 'врач', 'диагност'],
    label: 'Медицинские центры',
    filters: [
      '["amenity"="clinic"]',
      '["amenity"="hospital"]',
      '["amenity"="doctors"]',
      '["healthcare"="clinic"]',
    ],
  },
  {
    keywords: ['мебел', 'столярн', 'плотник'],
    label: 'Мебель и мастерские',
    filters: ['["shop"="furniture"]', '["craft"="carpenter"]', '["craft"="joiner"]'],
  },
  {
    keywords: ['фотостуди', 'фотограф'],
    label: 'Фотоуслуги',
    filters: ['["shop"="photo"]', '["craft"="photographer"]', '["studio"="photo"]'],
  },
  {
    keywords: ['цвет', 'флорист', 'букет'],
    label: 'Цветы',
    filters: ['["shop"="florist"]'],
  },
  {
    keywords: ['типограф', 'полиграф', 'печат'],
    label: 'Полиграфия',
    filters: ['["shop"="printer"]', '["craft"="printer"]'],
  },
  {
    keywords: ['риэлтор', 'недвижим', 'агентство недвижимости'],
    label: 'Недвижимость',
    filters: ['["office"="estate_agent"]'],
  },
  {
    keywords: ['страхов', 'бухгалтер', 'аудит', 'налог', 'финанс'],
    label: 'Финансовые и бухгалтерские услуги',
    filters: [
      '["office"="accountant"]',
      '["office"="insurance"]',
      '["office"="financial"]',
    ],
  },
  {
    keywords: ['школ', 'репетитор', 'образован', 'курс', 'обучен', 'автошкол', 'языков'],
    label: 'Образование',
    filters: [
      '["amenity"="school"]',
      '["amenity"="language_school"]',
      '["amenity"="driving_school"]',
      '["amenity"="music_school"]',
    ],
  },
  {
    keywords: ['кафе', 'кофейн', 'ресторан', 'пекарн', 'пицц', 'суши', 'столов'],
    label: 'Кафе и рестораны',
    filters: [
      '["amenity"="cafe"]',
      '["amenity"="restaurant"]',
      '["amenity"="bar"]',
      '["amenity"="fast_food"]',
      '["shop"="bakery"]',
    ],
  },
  {
    keywords: ['фитнес', 'спортзал', 'тренажер', 'йог', 'бассейн'],
    label: 'Фитнес и спорт',
    filters: [
      '["leisure"="fitness_centre"]',
      '["leisure"="sports_centre"]',
      '["leisure"="swimming_pool"]',
    ],
  },
  {
    keywords: ['гостиниц', 'отель', 'хостел', 'база отдыха'],
    label: 'Гостиницы',
    filters: ['["tourism"="hotel"]', '["tourism"="guest_house"]', '["tourism"="hostel"]'],
  },
  {
    keywords: ['аптек', 'фарм'],
    label: 'Аптеки',
    filters: ['["amenity"="pharmacy"]'],
  },
  {
    keywords: ['зоомагаз', 'зооуслуг', 'груминг'],
    label: 'Зооуслуги',
    filters: ['["shop"="pet"]', '["shop"="pet_grooming"]'],
  },
  {
    keywords: ['косметик', 'парфюм'],
    label: 'Косметика и парфюмерия',
    filters: ['["shop"="cosmetics"]', '["shop"="perfumery"]'],
  },
  {
    keywords: ['продукт', 'супермаркет', 'магазин'],
    label: 'Магазины',
    filters: ['["shop"="supermarket"]', '["shop"="convenience"]', '["shop"="mall"]'],
  },
];

const OSM_TAG_CATEGORY_LABELS: Record<string, string> = {
  'amenity=dentist': 'Стоматология',
  'healthcare=dentist': 'Стоматология',
  'amenity=clinic': 'Клиника',
  'amenity=hospital': 'Больница',
  'amenity=doctors': 'Медицинский центр',
  'amenity=veterinary': 'Ветеринарная клиника',
  'amenity=pharmacy': 'Аптека',
  'amenity=school': 'Школа',
  'amenity=language_school': 'Языковая школа',
  'amenity=driving_school': 'Автошкола',
  'amenity=cafe': 'Кафе',
  'amenity=restaurant': 'Ресторан',
  'amenity=bar': 'Бар',
  'amenity=fast_food': 'Фастфуд',
  'shop=car_repair': 'Автосервис',
  'shop=car_wash': 'Автомойка',
  'shop=tyres': 'Шиномонтаж',
  'shop=beauty': 'Салон красоты',
  'shop=hairdresser': 'Парикмахерская',
  'shop=furniture': 'Мебельный салон',
  'shop=florist': 'Цветочный магазин',
  'shop=bakery': 'Пекарня',
  'shop=photo': 'Фотосалон',
  'shop=printer': 'Полиграфия',
  'shop=pet': 'Зоомагазин',
  'shop=cosmetics': 'Магазин косметики',
  'shop=supermarket': 'Супермаркет',
  'shop=convenience': 'Магазин у дома',
  'office=lawyer': 'Юридические услуги',
  'office=notary': 'Нотариус',
  'office=accountant': 'Бухгалтерские услуги',
  'office=insurance': 'Страховая компания',
  'office=estate_agent': 'Агентство недвижимости',
  'office=architect': 'Архитектурное бюро',
  'craft=painter': 'Малярные работы',
  'craft=tiler': 'Плиточные работы',
  'craft=plumber': 'Сантехнические работы',
  'craft=carpenter': 'Столярные работы',
  'craft=builder': 'Строительные работы',
  'healthcare=clinic': 'Клиника',
  'leisure=fitness_centre': 'Фитнес-клуб',
  'leisure=sports_centre': 'Спортивный центр',
  'leisure=spa': 'Спа-салон',
  'tourism=hotel': 'Отель',
  'tourism=guest_house': 'Гостевой дом',
};

function categoryFromOsmTags(tags: Record<string, string>, fallback: string): string {
  const keys = ['amenity', 'shop', 'office', 'craft', 'healthcare', 'leisure', 'tourism'];
  for (const key of keys) {
    const value = tags[key];
    if (value && OSM_TAG_CATEGORY_LABELS[`${key}=${value}`]) {
      return OSM_TAG_CATEGORY_LABELS[`${key}=${value}`];
    }
  }
  const shop = tags.shop || tags.craft || tags.office || tags.tourism;
  if (shop) {
    return shop
      .replace(/[_-]+/g, ' ')
      .replace(/^\p{Ll}/u, (ch) => ch.toUpperCase());
  }
  return fallback;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

async function runOverpass(query: string): Promise<OverpassElement[]> {
  let lastError = '';
  const totalRounds = 3;
  for (let round = 0; round < totalRounds; round++) {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': OSM_USER_AGENT,
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(25000),
        });
        const bodyText = await res.text();
        if (!res.ok) {
          lastError = `HTTP ${res.status} (${endpoint})`;
          if (res.status >= 500) await sleep(1200);
          continue;
        }
        let data: { elements?: OverpassElement[]; remark?: string };
        try {
          data = JSON.parse(bodyText) as { elements?: OverpassElement[]; remark?: string };
        } catch {
          // Mirrors often return an HTML/XML maintenance page with HTTP 200
          const snippet = stripHtmlTags(bodyText).slice(0, 140);
          lastError = `${snippet || 'некорректный ответ'} (${endpoint})`;
          continue;
        }
        if (!Array.isArray(data.elements)) {
          lastError = data.remark || `Некорректный ответ Overpass (${endpoint})`;
          continue;
        }
        return data.elements;
      } catch (err) {
        lastError = `${extractRawErrorMessage(err)} (${endpoint})`;
      }
    }
    if (round < totalRounds - 1) {
      // Public Overpass mirrors are often temporarily overloaded — back off and retry
      await sleep(1800 + round * 1200);
    }
  }
  throw new Error(lastError || 'Overpass API недоступен');
}

function normalizeWebsiteUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const first = raw.split(/[;\s]+/).map((s) => s.trim()).find(Boolean);
  if (!first) return undefined;
  const candidate = /^https?:\/\//i.test(first)
    ? first
    : `https://${first.replace(/^\/+/, '')}`;
  return isSafeHttpUrl(candidate) ? candidate : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickCandidateLeads(leads: BusinessLead[], pageSize: number): BusinessLead[] {
  const limit = Math.min(Math.max(pageSize, 1), 30);
  const shuffled = shuffleArray(leads);
  const withSite = shuffled.filter((l) => Boolean(l.websiteUrl));
  const withoutSite = shuffled.filter((l) => !l.websiteUrl);
  const siteTarget = Math.min(withSite.length, Math.ceil(limit * 0.7));
  const picked = [
    ...withSite.slice(0, siteTarget),
    ...withoutSite.slice(0, Math.max(0, limit - siteTarget)),
  ];
  if (picked.length < limit) {
    for (const lead of withSite.slice(siteTarget)) {
      if (picked.length >= limit) break;
      if (!picked.includes(lead)) picked.push(lead);
    }
  }
  return picked.slice(0, limit);
}

interface OsmSearchMeta {
  discoveredBy: 'manual' | 'autopilot';
  autoPickedCity?: string;
  region?: AutopilotRegion;
  regionCode?: string;
  allowedCountries?: Set<string>;
  cityHint?: string;
  countryHint?: string;
}

async function searchOsmBusinesses(
  query: string,
  pageSize: number,
  meta?: OsmSearchMeta
): Promise<{ leads: BusinessLead[]; rawCount: number; error?: string }> {
  try {
    const { geo, matchedCity, error: geoError } = await geocodeQuery(query, meta?.cityHint);
    if (!geo) {
      return {
        leads: [],
        rawCount: 0,
        error: geoError
          ? `Не удалось определить город через Nominatim: ${geoError}`
          : 'Не удалось определить город в запросе. Укажите город, например: «стоматология Алматы».',
      };
    }

    const queryLower = query.toLowerCase();
    const rule = OSM_CATEGORY_RULES.find((r) =>
      r.keywords.some((keyword) => queryLower.includes(keyword))
    );

    let filters: string[];
    let fallbackLabel = 'Локальный бизнес';
    if (rule) {
      filters = rule.filters;
      fallbackLabel = rule.label;
    } else {
      const cityWords = new Set(
        `${matchedCity || ''} ${meta?.cityHint || ''}`.toLowerCase().split(/\s+/).filter(Boolean)
      );
      const keyword = query
        .split(/[^0-9A-Za-zА-Яа-яЁё-]+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 4 && !cityWords.has(w.toLowerCase()))
        .sort((a, b) => b.length - a.length)[0];
      if (!keyword) {
        return {
          leads: [],
          rawCount: 0,
          error:
            'Не удалось распознать нишу в запросе. Пример: «стоматология Алматы», «автосервис Варшава».',
        };
      }
      filters = [`["name"~"${escapeRegExp(keyword)}",i]`];
    }

    const [south, north, west, east] = geo.boundingBox;
    const bbox = `${south},${west},${north},${east}`;
    const clauses = filters.map((f) => `  nwr${f}(${bbox});`).join('\n');
    const overpassQuery = `[out:json][timeout:25];\n(\n${clauses}\n);\nout center 80;`;

    const elements = await runOverpass(overpassQuery);
    const now = new Date().toISOString();
    const cityLabel = matchedCity || meta?.autoPickedCity || geo.city || '';

    const mapped: BusinessLead[] = [];
    for (const el of elements) {
      const tags = el.tags || {};
      const name = tags.name?.trim();
      if (!name) continue;
      if (
        Object.keys(tags).some(
          (key) =>
            key.startsWith('disused:') ||
            key.startsWith('abandoned:') ||
            key.startsWith('was:') ||
            key.startsWith('razed:')
        )
      ) {
        continue;
      }
      const lat = el.type === 'node' ? el.lat : el.center?.lat;
      const lng = el.type === 'node' ? el.lon : el.center?.lon;
      const mapUrl = `https://www.openstreetmap.org/${el.type}/${el.id}`;

      const addressParts = [
        [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' '),
        tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
        tags['addr:postcode'],
      ].filter(Boolean);
      const address = tags['addr:full'] || addressParts.join(', ') || cityLabel || undefined;

      const websiteUrl = normalizeWebsiteUrl(
        tags.website || tags['contact:website'] || tags.url
      );
      const phone =
        tags.phone || tags['contact:phone'] || tags['contact:mobile'] || undefined;
      const tgFromWebsite =
        websiteUrl && /t\.me|telegram\.me/i.test(websiteUrl)
          ? normalizeTelegram(websiteUrl)
          : {};
      const tgFromTags = normalizeTelegram(tags['contact:telegram'] || tags.telegram);
      const tg = tgFromTags.telegramUrl ? tgFromTags : tgFromWebsite;

      const category = categoryFromOsmTags(tags, fallbackLabel);
      const sourceLinks: GroundedLink[] = [
        { title: `${name} на OpenStreetMap`, url: mapUrl, kind: 'osm' },
      ];
      if (websiteUrl) {
        sourceLinks.push({
          title: tg.telegramUrl ? 'Telegram-канал / профиль' : 'Официальный сайт',
          url: websiteUrl,
          kind: tg.telegramUrl ? 'telegram' : 'web',
        });
      }

      mapped.push({
        id: createLeadId(),
        name,
        category,
        query,
        origin: 'osm',
        discoveredBy: meta?.discoveredBy ?? 'manual',
        autoPickedCity: meta?.autoPickedCity,
        region: meta?.region,
        countryCode: geo.countryCode,
        countryName: meta?.countryHint || geo.countryName,
        placeId: `osm:${el.type}/${el.id}`,
        address,
        lat: typeof lat === 'number' ? lat : undefined,
        lng: typeof lng === 'number' ? lng : undefined,
        phone,
        websiteUrl,
        mapUrl,
        telegramHandle: tg.telegramHandle,
        telegramUrl: tg.telegramUrl,
        socialLinks: [],
        description: `${name} — ${category}${address ? `, ${address}` : ''}. Данные OpenStreetMap.`,
        openingHours: tags.opening_hours ? [tags.opening_hours] : undefined,
        sourceLinks,
        enriched: Boolean(tg.telegramUrl),
        createdAt: now,
      });
    }

    const rawCount = mapped.length;
    let filtered = mapped;
    if (meta?.allowedCountries) {
      if (geo.countryCode && !meta.allowedCountries.has(geo.countryCode)) {
        filtered = [];
      } else {
        filtered = filtered.filter((lead) =>
          matchesRegionAddressFallback(lead.address, meta.region)
        );
      }
    }

    return { leads: pickCandidateLeads(filtered, pageSize), rawCount };
  } catch (err) {
    return {
      leads: [],
      rawCount: 0,
      error: `Ошибка поиска по OpenStreetMap: ${extractRawErrorMessage(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// DuckDuckGo web search (no API key) for Telegram channels / web pages
// ---------------------------------------------------------------------------

interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
}

function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function getHtmlAttr(attrStr: string, name: string): string | undefined {
  const re = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrStr.match(re);
  return m ? m[1] ?? m[2] : undefined;
}

function unwrapDuckDuckGoUrl(rawHref: string): string | null {
  try {
    let href = decodeHtmlEntities(rawHref.trim());
    if (href.startsWith('//')) href = `https:${href}`;
    if (href.startsWith('/')) href = `https://duckduckgo.com${href}`;
    const parsed = new URL(href);
    if (/(^|\.)duckduckgo\.com$/i.test(parsed.hostname)) {
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) return isSafeHttpUrl(uddg) ? uddg : null;
    }
    return isSafeHttpUrl(parsed.toString()) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function parseDuckDuckGoHtml(html: string, maxResults: number): WebSearchResult[] {
  const links: Array<{ url: string; title: string }> = [];
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) && links.length < maxResults * 3) {
    const attrs = m[1];
    const cls = getHtmlAttr(attrs, 'class') || '';
    if (!/result__a|result-link/.test(cls)) continue;
    const href = getHtmlAttr(attrs, 'href');
    if (!href) continue;
    const url = unwrapDuckDuckGoUrl(href);
    const title = stripHtmlTags(m[2]);
    if (url && title) links.push({ url, title });
  }

  const snippets: string[] = [];
  const snippetRe = /<(a|div|span|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  while ((m = snippetRe.exec(html)) && snippets.length < maxResults * 3) {
    const cls = getHtmlAttr(m[2], 'class') || '';
    if (!/result__snippet|result-snippet/.test(cls)) continue;
    const text = stripHtmlTags(m[3]);
    if (text) snippets.push(text);
  }

  const seen = new Set<string>();
  const results: WebSearchResult[] = [];
  for (let i = 0; i < links.length && results.length < maxResults; i++) {
    const link = links[i];
    if (seen.has(link.url)) continue;
    seen.add(link.url);
    results.push({ ...link, snippet: snippets[i] || '' });
  }
  return results;
}

async function fetchDuckDuckGoPage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);
  return res.text();
}

async function searchDuckDuckGo(
  query: string,
  maxResults = 10
): Promise<{ results: WebSearchResult[]; error?: string }> {
  const params = new URLSearchParams({ q: query, kl: 'ru-ru' });
  let error: string | undefined;

  try {
    const html = await fetchDuckDuckGoPage(`${DUCKDUCKGO_HTML_URL}?${params.toString()}`);
    const parsed = parseDuckDuckGoHtml(html, maxResults);
    if (parsed.length > 0) return { results: parsed };
    if (/captcha|anomaly|robot/i.test(html.slice(0, 4000))) {
      error = 'DuckDuckGo запросил проверку на робота.';
    }
  } catch (err) {
    error = extractRawErrorMessage(err);
  }

  try {
    const liteHtml = await fetchDuckDuckGoPage(`${DUCKDUCKGO_LITE_URL}?${params.toString()}`);
    const parsedLite = parseDuckDuckGoHtml(liteHtml, maxResults);
    if (parsedLite.length > 0) return { results: parsedLite };
  } catch (err) {
    error = error || extractRawErrorMessage(err);
  }

  return { results: [], error: error || 'Поиск DuckDuckGo не дал результатов.' };
}

async function searchLyzemTelegram(
  query: string,
  maxResults = 15
): Promise<{ results: WebSearchResult[]; error?: string }> {
  try {
    const url = `${LYZEM_SEARCH_URL}?q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { results: [], error: `Lyzem HTTP ${res.status}` };
    const html = await res.text();
    const results: WebSearchResult[] = [];
    const liRe = /<li\b[^>]*class="[^"]*search-result[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
    let m: RegExpExecArray | null;
    while ((m = liRe.exec(html)) && results.length < maxResults) {
      const block = m[1];
      const titleMatch = block.match(
        /<p\b[^>]*class="[^"]*search-result-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i
      );
      if (!titleMatch) continue;
      const anchor = titleMatch[1].match(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!anchor) continue;
      const resultUrl = decodeHtmlEntities(anchor[1]).trim();
      const title = stripHtmlTags(anchor[2]);
      if (!resultUrl || !title) continue;
      const descrMatch = block.match(
        /<p\b[^>]*class="[^"]*search-result-descr[^"]*"[^>]*>([\s\S]*?)<\/p>/i
      );
      const snippet = descrMatch ? stripHtmlTags(descrMatch[1]) : '';
      results.push({ title, url: resultUrl, snippet });
    }
    if (results.length === 0) {
      return { results: [], error: 'Lyzem не вернул публичных Telegram-каналов.' };
    }
    return { results };
  } catch (err) {
    return { results: [], error: extractRawErrorMessage(err) };
  }
}

async function searchTelegramViaWeb(
  query: string,
  limit: number
): Promise<{ leads: BusinessLead[]; warning?: string }> {
  const maxResults = Math.min(Math.max(limit, 3), 10);
  const now = new Date().toISOString();
  const [lyzemSearch, tgSearch, webSearch] = await Promise.all([
    searchLyzemTelegram(query, maxResults * 2),
    searchDuckDuckGo(`site:t.me ${query}`, maxResults),
    searchDuckDuckGo(`${query} telegram`, maxResults),
  ]);

  const queryLower = query.toLowerCase();
  const matchedRule = OSM_CATEGORY_RULES.find((rule) =>
    rule.keywords.some((keyword) => queryLower.includes(keyword))
  );
  const category = matchedRule?.label || 'Бизнес из Telegram / Веба';
  const leads: BusinessLead[] = [];
  const seenHandles = new Set<string>();
  const seenWebKeys = new Set<string>();

  const pushTelegramResult = (res: WebSearchResult): void => {
    try {
      const u = new URL(res.url);
      if (!/(^|\.)(t\.me|telegram\.me)$/i.test(u.hostname)) return;
      const segments = u.pathname.split('/').filter(Boolean);
      if (segments[0] === 's') segments.shift();
      if (segments.length === 0) return;
      const first = segments[0];
      const reserved = ['share', 'joinchat', 'addstickers', 'proxy', 'socks', 'iv', 'login', 'setlanguage'];
      if (first.startsWith('+') || reserved.includes(first.toLowerCase())) return;
      if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(first)) return;
      const handle = `@${first}`;
      if (seenHandles.has(handle.toLowerCase())) return;
      seenHandles.add(handle.toLowerCase());

      const cleanTitle = res.title
        .replace(/\s*[–—-]\s*Telegram.*$/i, '')
        .replace(/^Telegram:\s*/i, '')
        .replace(/\s*[–—-]\s*t\.me.*$/i, '')
        .trim();
      const tgUrl = `https://t.me/${first}`;
      const displayName =
        cleanTitle && cleanTitle.length >= 18 ? cleanTitle : `${cleanTitle || 'Telegram'} · ${handle}`;
      leads.push({
        id: createLeadId(),
        name: displayName,
        category,
        query,
        origin: 'telegram',
        discoveredBy: 'manual',
        telegramHandle: handle,
        telegramUrl: tgUrl,
        telegramSourceChat: 'Каталог Telegram (Lyzem) / веб-поиск',
        socialLinks: [],
        description:
          res.snippet ||
          `${cleanTitle || handle} — публичный Telegram-канал/профиль, найденный через каталог Lyzem.`,
        sourceLinks: [
          { title: `Telegram ${handle}`, url: tgUrl, kind: 'telegram' },
          ...(res.url !== tgUrl
            ? [{ title: 'Найденная публикация', url: res.url, kind: 'web' as const }]
            : []),
        ],
        enriched: false,
        createdAt: now,
      });
    } catch {
      // ignore malformed URLs
    }
  };

  for (const res of [...lyzemSearch.results, ...tgSearch.results]) {
    if (leads.length >= maxResults) break;
    pushTelegramResult(res);
  }

  for (const res of webSearch.results) {
    if (leads.length >= maxResults) break;
    const before = leads.length;
    pushTelegramResult(res);
    if (leads.length > before) continue;
    if (!/telegram|телеграм/i.test(`${res.title} ${res.snippet}`)) continue;
    try {
      const u = new URL(res.url);
      const key = `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
      if (seenWebKeys.has(key) || isSocialOrDirectoryOnlyUrl(res.url)) continue;
      seenWebKeys.add(key);
      const cleanName =
        res.title.replace(/\s*[–—-]\s*[^–—-]{2,40}$/, '').trim() || u.hostname;
      leads.push({
        id: createLeadId(),
        name: cleanName,
        category,
        query,
        origin: 'telegram',
        discoveredBy: 'manual',
        websiteUrl: res.url,
        telegramSourceChat: 'Веб-поиск DuckDuckGo',
        socialLinks: [],
        description:
          res.snippet || `${cleanName} — страница компании, найденная через DuckDuckGo.`,
        sourceLinks: [
          { title: 'Сайт / страница компании', url: res.url, kind: 'web' },
        ],
        enriched: false,
        createdAt: now,
      });
    } catch {
      // ignore malformed URLs
    }
  }

  let warning: string | undefined;
  if (leads.length === 0) {
    const errors = [lyzemSearch.error, tgSearch.error, webSearch.error].filter(Boolean);
    warning = errors.length > 0
      ? `Поиск в Telegram/вебе: ${errors.join('; ')}`
      : 'Поиск в Telegram/вебе не вернул публичных каналов или страниц по этому запросу. Попробуйте другой запрос или источник OpenStreetMap.';
  }
  return { leads: leads.slice(0, maxResults), warning };
}

function clampScore(val: unknown, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(10, Math.max(1, Math.round(val)));
}

interface DetailedSiteInspection {
  signals: SiteTechnicalSignals;
  title?: string;
  metaDescription?: string;
  headings: string[];
  textSnippet: string;
  textLength: number;
  extractedTelegram?: { telegramHandle?: string; telegramUrl?: string };
  extractedSocials: string[];
}

const GENERIC_FONT_TOKENS = new Set([
  'inherit',
  'initial',
  'unset',
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  '-apple-system',
  'blinkmacsystemfont',
  'segoe ui',
  'roboto',
  'helvetica',
  'helvetica neue',
  'arial',
  'times new roman',
  'tahoma',
  'verdana',
  'georgia',
  'courier new',
  'consolas',
  'monaco',
  'menlo',
  'liberation mono',
  'sfmono-regular',
  'apple color emoji',
  'segoe ui emoji',
  'noto color emoji',
  'eicons',
  'fontawesome',
  'font awesome',
  'dashicons',
  'simple-line-icons',
  'vcpb-plugin-icons',
  'icomoon',
  'slick',
  'swiper-icons',
]);

async function inspectWebsiteSignals(rawUrl: string): Promise<DetailedSiteInspection> {
  const emptyResult = (reason: string, botProtected = false): DetailedSiteInspection => ({
    signals: {
      reachable: false,
      botProtected,
      finalUrl: rawUrl,
      usesHttps: rawUrl.startsWith('https://'),
      hasViewportMeta: false,
      stack: [],
      fonts: [],
      layoutFeatures: [],
      widgets: [],
      redFlags: botProtected ? [] : [reason],
      modernIndex: botProtected ? 6 : 3,
    },
    headings: [],
    textSnippet: '',
    textLength: 0,
    extractedSocials: [],
  });

  try {
    const res = await fetch(rawUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(6500),
    });

    if (!res.ok) {
      const isBotBlock = res.status === 401 || res.status === 403 || res.status === 429 || res.status === 503;
      return emptyResult(`Сервер сайта вернул ошибку HTTP ${res.status}`, isBotBlock);
    }

    const finalUrl = res.url || rawUrl;
    const usesHttps = finalUrl.startsWith('https://');
    const html = (await res.text()).slice(0, 700_000);

    // Fetch up to 3 external stylesheets to inspect real CSS layout & typography
    const cssUrls = Array.from(
      html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/gi)
    )
      .map((m) => {
        try {
          return new URL(m[1], finalUrl).href;
        } catch {
          return null;
        }
      })
      .filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)))
      .slice(0, 3);

    const cssBodies = await Promise.all(
      cssUrls.map(async (cu) => {
        try {
          const cr = await fetch(cu, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(3500),
          });
          if (!cr.ok) return '';
          return (await cr.text()).slice(0, 70_000);
        } catch {
          return '';
        }
      })
    );

    const combinedCssAndHtml = `${html}\n${cssBodies.join('\n')}`;
    const hasViewportMeta = /<meta[^>]+name=["']viewport["']/i.test(html);
    const hasOgImage = /property=["']og:image["']/i.test(html);
    const hasStructuredData = /application\/ld\+json/i.test(html);

    // Detect tech stack & builders
    const stack: string[] = [];
    if (/_next\/static|__NEXT_DATA__/i.test(html)) stack.push('Next.js');
    else if (/__NUXT__|_nuxt\//i.test(html)) stack.push('Nuxt');
    else if (/astro-island|data-astro/i.test(html)) stack.push('Astro');

    if (/webflow\.js|data-wf-site|w-nav/i.test(html)) stack.push('Webflow');
    if (/framerusercontent|data-framer/i.test(html)) stack.push('Framer');
    if (/tildacdn|tilda-blocks/i.test(html)) {
      stack.push(/t396|t-records/i.test(html) ? 'Tilda (Zero Block)' : 'Tilda');
    }
    if (/wix\.com|wixstatic/i.test(html)) stack.push('Wix');
    if (/cdn\.shopify\.com/i.test(html)) stack.push('Shopify');
    if (/elementor/i.test(html)) stack.push('Elementor');
    if (/wpbakery|vc_row|js_composer/i.test(combinedCssAndHtml)) stack.push('WPBakery');
    if (/wp-content|wp-includes/i.test(html) && !stack.includes('Elementor') && !stack.includes('WPBakery')) {
      stack.push('WordPress');
    }
    if (/\/bitrix\//i.test(html)) stack.push('1C-Битрикс');
    if (/tailwind/i.test(combinedCssAndHtml)) stack.push('Tailwind CSS');

    // Detect custom web fonts (excluding icon & generic system fonts)
    const fontSet = new Set<string>();
    const googleFontMatches = html.matchAll(/fonts\.googleapis\.com\/css2?\?[^"']*family=([^"'&]+)/gi);
    for (const m of googleFontMatches) {
      const families = decodeURIComponent(m[1]).split('|');
      for (const fam of families) {
        const clean = fam.split(':')[0].replace(/\+/g, ' ').trim();
        if (clean && !GENERIC_FONT_TOKENS.has(clean.toLowerCase())) {
          fontSet.add(clean);
        }
      }
    }
    const fontFamilyMatches = combinedCssAndHtml.matchAll(/font-family\s*:\s*([^;}{]{2,80})/gi);
    for (const m of fontFamilyMatches) {
      const parts = m[1].split(',');
      for (const rawPart of parts) {
        const clean = rawPart
          .replace(/!important/gi, '')
          .replace(/["']/g, '')
          .trim();
        if (
          clean &&
          clean.length >= 3 &&
          clean.length <= 32 &&
          !/^var\(/i.test(clean) &&
          !/^wf_/i.test(clean) &&
          !/^--/.test(clean) &&
          !/icon|emoji|mono|fallback|inherit/i.test(clean) &&
          !GENERIC_FONT_TOKENS.has(clean.toLowerCase())
        ) {
          fontSet.add(clean);
        }
      }
      if (fontSet.size >= 5) break;
    }
    const fonts = Array.from(fontSet).slice(0, 4);

    // Modern CSS & visual media features
    const usesCssFlex = /display\s*:\s*flex/i.test(combinedCssAndHtml);
    const usesCssGrid = /display\s*:\s*grid/i.test(combinedCssAndHtml);
    const usesCssVars = /--[a-z0-9-]{2,}\s*:/i.test(combinedCssAndHtml);
    const usesClamp = /clamp\(/i.test(combinedCssAndHtml);
    const hasMediaQueries = /@media\s*\(/i.test(combinedCssAndHtml);
    const hasModernMotion = /gsap|framer-motion|aos\.css|swiper|lenis|locomotive|lottie|@keyframes/i.test(
      combinedCssAndHtml
    );

    const imgCount = (html.match(/<img\b/gi) || []).length;
    const inlineSvgCount = (html.match(/<svg\b/gi) || []).length;
    const webpCount = (html.match(/\.webp|\.avif|<picture\b/gi) || []).length;
    const videoCount = (html.match(/<video\b|youtube\.com|vimeo\.com/gi) || []).length;

    const layoutFeatures: string[] = [];
    if (usesCssGrid) layoutFeatures.push('CSS Grid');
    if (usesCssFlex) layoutFeatures.push('Flexbox');
    if (usesCssVars) layoutFeatures.push('CSS-переменные');
    if (usesClamp) layoutFeatures.push('Адаптивная типографика clamp()');
    if (webpCount > 0) layoutFeatures.push('WebP/AVIF медиа');
    if (inlineSvgCount >= 10) layoutFeatures.push(`${inlineSvgCount} SVG-иконок`);
    if (videoCount > 0) layoutFeatures.push('Видео-контент');
    if (hasModernMotion) layoutFeatures.push('Современные анимации/слайдеры');
    if (hasOgImage) layoutFeatures.push('OpenGraph');
    if (hasStructuredData) layoutFeatures.push('Schema.org');

    // Widgets & real contact links scraped directly from HTML
    const widgets: string[] = [];
    if (/wa\.me\/|api\.whatsapp\.com|whatsapp/i.test(html)) widgets.push('WhatsApp');
    if (/t\.me\/|telegram\.me\//i.test(html)) widgets.push('Telegram');
    if (/yclients|altegio|calendly|dikidi|medflex|prodoctorov/i.test(html)) {
      widgets.push('Онлайн-запись');
    }
    if (/marquiz|envybox|quiz/i.test(html)) widgets.push('Квиз/калькулятор');
    if (/jivosite|jivo|bitrix24|amocrm|carrotquest|intercom|crisp/i.test(html)) {
      widgets.push('CRM/Онлайн-чат');
    }
    const formCount = (html.match(/<form\b/gi) || []).length;
    if (formCount > 0) widgets.push(`Формы (${formCount})`);
    if (/href=["']tel:/i.test(html)) widgets.push('Клик-звонок tel:');

    // Extract actual Telegram & Social links from HTML
    let extractedTelegram: { telegramHandle?: string; telegramUrl?: string } | undefined;
    const tgHrefMatch = html.match(
      /href=["'](https?:\/\/(?:t\.me|telegram\.me)\/(?!share\b)[a-zA-Z0-9_+/]{3,64})["']/i
    );
    if (tgHrefMatch?.[1]) {
      const norm = normalizeTelegram(tgHrefMatch[1]);
      if (norm.telegramUrl) extractedTelegram = norm;
    }

    const socialSet = new Set<string>();
    for (const sm of html.matchAll(
      /href=["'](https?:\/\/(?:www\.)?(?:instagram\.com|vk\.com|youtube\.com|tiktok\.com|facebook\.com)\/[^"'\s<>]{2,80})["']/gi
    )) {
      if (isSafeHttpUrl(sm[1])) socialSet.add(sm[1]);
      if (socialSet.size >= 4) break;
    }

    // Legacy / Red Flags detection
    const redFlags: string[] = [];
    if (!usesHttps) redFlags.push('Сайт работает по HTTP без SSL-шифрования');
    if (!hasViewportMeta) redFlags.push('Отсутствует meta viewport (нет мобильной адаптации)');

    const tableCount = (html.match(/<table\b/gi) || []).length;
    if (tableCount > 3 && !usesCssGrid) {
      redFlags.push(`Табличная вёрстка (${tableCount} <table>)`);
    }
    if (/<frameset|<marquee|<font\b/i.test(html)) {
      redFlags.push('Устаревшие HTML4-теги (<font>/<marquee>/<frameset>)');
    }
    const hasModernBuilder = stack.some((s) =>
      ['Tilda (Zero Block)', 'Tilda', 'Webflow', 'Framer', 'Next.js', 'Nuxt', 'Shopify'].includes(s)
    );
    if (/jquery[.-]?1\.[0-9.]+/i.test(html) && !hasModernBuilder) {
      redFlags.push('Устаревший jQuery 1.x');
    }
    if (/col-xs-|navbar-default|panel-default/i.test(combinedCssAndHtml)) {
      redFlags.push('Устаревший Bootstrap 2/3');
    }
    if (stack.includes('WPBakery')) {
      redFlags.push('Устаревший конструктор WPBakery');
    }
    if (!usesCssGrid && !usesCssFlex && !usesCssVars && cssBodies.length > 0) {
      redFlags.push('Отсутствуют современные CSS-сетки (Flexbox/Grid)');
    }
    if (fonts.length === 0 && cssBodies.length > 0) {
      redFlags.push('Не обнаружены кастомные веб-шрифты');
    }
    if (imgCount < 3 && inlineSvgCount < 3) {
      redFlags.push('Крайне мало визуального контента и графики');
    }
    const yearMatch = html.match(/©\s*(?:20\d{2}|19\d{2})(?:\s*[-–—]\s*(20\d{2}))?/i);
    const latestYear = yearMatch ? Number(yearMatch[1] || yearMatch[0].match(/\d{4}/)?.[0]) : undefined;
    if (latestYear && latestYear <= 2021) {
      redFlags.push(`Копирайт в футере устарел (${latestYear})`);
    }

    // Compute objective modernIndex (1..10)
    let score = 4;
    if (usesHttps) score += 1;
    if (hasViewportMeta) score += 1;
    if (usesCssGrid && usesCssVars) score += 1;
    else if (usesCssFlex && hasMediaQueries) score += 0.5;
    if (usesClamp || hasModernMotion) score += 0.5;
    if (fonts.length > 0) score += 1;
    if (webpCount > 0 || inlineSvgCount >= 15 || videoCount > 0) score += 1;
    if (
      stack.some((s) =>
        ['Next.js', 'Nuxt', 'Astro', 'Webflow', 'Framer', 'Tilda (Zero Block)', 'Tailwind CSS', 'Shopify'].includes(s)
      )
    ) {
      score += 1;
    }
    if (widgets.length >= 2) score += 0.5;
    if (latestYear && latestYear >= 2024) score += 0.5;

    // Penalize verified red flags
    score -= redFlags.length * 1.1;
    const modernIndex = Math.min(10, Math.max(1, Math.round(score)));

    // Extract readable headings & visible text digest for audit enrichment
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
    const metaDescription = html
      .match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1]
      ?.trim();

    const stripTags = (s: string) =>
      s
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, ' ')
        .trim();

    const headings = Array.from(html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi))
      .map((m) => stripTags(m[1]))
      .filter((h) => h.length > 2 && h.length < 140)
      .slice(0, 10);

    const bodyOnly = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');
    const cleanText = stripTags(bodyOnly);
    const textSnippet = cleanText.slice(0, 1800);

    return {
      signals: {
        reachable: true,
        finalUrl,
        usesHttps,
        hasViewportMeta,
        stack,
        fonts,
        layoutFeatures,
        widgets,
        redFlags,
        modernIndex,
      },
      title,
      metaDescription,
      headings,
      textSnippet,
      textLength: cleanText.length,
      extractedTelegram,
      extractedSocials: Array.from(socialSet),
    };
  } catch (err) {
    return emptyResult(
      `Сайт не отвечает или блокирует загрузку (${err instanceof Error ? err.message : 'таймаут'})`
    );
  }
}

function isClearlyModernSite(signals?: SiteTechnicalSignals): boolean {
  if (!signals) return false;
  return Boolean(
    signals.reachable &&
      !signals.botProtected &&
      ((signals.modernIndex >= 7 && signals.redFlags.length === 0) ||
        (signals.modernIndex >= 8 && signals.redFlags.length <= 1))
  );
}

interface CandidateInspectionPair {
  lead: BusinessLead;
  inspection?: DetailedSiteInspection;
}

async function preInspectCandidates(
  candidates: BusinessLead[],
  qualityFilter: AutopilotQualityFilter
): Promise<{
  selected: CandidateInspectionPair[];
  skippedModernCount: number;
}> {
  const seenDomains = new Set<string>();
  const deduped: BusinessLead[] = [];
  for (const lead of candidates) {
    if (isSafeHttpUrl(lead.websiteUrl) && !isSocialOrDirectoryOnlyUrl(lead.websiteUrl)) {
      try {
        const u = new URL(lead.websiteUrl);
        const siteKey = `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
        if (seenDomains.has(siteKey)) continue;
        seenDomains.add(siteKey);
      } catch {
        // ignore invalid URL
      }
    }
    deduped.push(lead);
  }
  const capped = deduped.slice(0, 8);
  const inspected = await Promise.all(
    capped.map(async (lead): Promise<CandidateInspectionPair> => {
      const hasUrl = isSafeHttpUrl(lead.websiteUrl);
      const hasRealWebsite = hasUrl && !isSocialOrDirectoryOnlyUrl(lead.websiteUrl);
      if (!hasRealWebsite || !lead.websiteUrl) {
        return { lead };
      }

      const inspection = await inspectWebsiteSignals(lead.websiteUrl);
      const tg = !lead.telegramUrl && inspection.extractedTelegram
        ? inspection.extractedTelegram
        : undefined;
      const mergedSocials =
        inspection.extractedSocials.length > 0
          ? Array.from(new Set([...lead.socialLinks, ...inspection.extractedSocials]))
          : lead.socialLinks;

      return {
        lead: {
          ...lead,
          techSignals: inspection.signals,
          telegramHandle: lead.telegramHandle ?? tg?.telegramHandle,
          telegramUrl: lead.telegramUrl ?? tg?.telegramUrl,
          socialLinks: mergedSocials,
        },
        inspection,
      };
    })
  );

  let skippedModernCount = 0;
  const filtered: CandidateInspectionPair[] = [];
  for (const pair of inspected) {
    if (qualityFilter !== 'all' && isClearlyModernSite(pair.inspection?.signals)) {
      skippedModernCount += 1;
      continue;
    }
    filtered.push(pair);
  }

  // Prioritize candidates with the weakest/red-flagged technical signals first
  filtered.sort((a, b) => {
    const scoreA = a.inspection?.signals.modernIndex ?? (isSafeHttpUrl(a.lead.websiteUrl) ? 5 : 2);
    const scoreB = b.inspection?.signals.modernIndex ?? (isSafeHttpUrl(b.lead.websiteUrl) ? 5 : 2);
    const flagsA = a.inspection?.signals.redFlags.length ?? 0;
    const flagsB = b.inspection?.signals.redFlags.length ?? 0;
    if (flagsB !== flagsA) return flagsB - flagsA;
    return scoreA - scoreB;
  });

  return { selected: filtered, skippedModernCount };
}

/**
 * Local heuristic website & design auditor.
 * Works fully offline from the technical signals extracted by inspectWebsiteSignals.
 */
function buildHeuristicAudit(
  lead: BusinessLead,
  inspection?: DetailedSiteInspection
): WebsiteAudit {
  const signals = inspection?.signals;
  const scannedAt = new Date().toISOString();
  const hasRealWebsite =
    isSafeHttpUrl(lead.websiteUrl) && !isSocialOrDirectoryOnlyUrl(lead.websiteUrl);

  if (!hasRealWebsite) {
    return {
      verdict: 'no_website',
      verdictLabel: isSafeHttpUrl(lead.websiteUrl)
        ? 'Нет отдельного сайта (только соцсеть/справочник)'
        : 'Нет полноценного сайта',
      websiteScore: 1,
      designScore: 1,
      issues: [
        'У бизнеса нет полноценного сайта с описанием услуг и формой заявки.',
        'Клиенты не могут оставить заявку онлайн — часть обращений теряется.',
      ],
      pitchSuggestions: [
        'Современный адаптивный лендинг с понятным оффером и быстрым первым экраном',
        'Онлайн-запись или квиз-калькулятор с отправкой заявки в Telegram',
        'Локальное продвижение: карточки в OpenStreetMap, 2ГИС и Яндекс Картах',
      ],
      salesPitch: `Здравствуйте! Посмотрел информацию о «${lead.name}» — у вас сильная ниша, но нет полноценного сайта, где клиент мог бы сразу понять услуги и оставить заявку. Могу собрать современный быстрый сайт с онлайн-записью и отправкой обращений в Telegram, чтобы заявки не терялись.`,
      techSignals: signals,
      scannedAt,
    };
  }

  if (!signals || !signals.reachable) {
    if (signals?.botProtected) {
      return {
        verdict: 'modern_ok',
        verdictLabel: 'Сайт за защитой от ботов — проверьте вручную',
        websiteScore: 7,
        designScore: 7,
        issues: [
          'Автоматическая проверка упёрлась в защиту от ботов/WAF (HTTP 401/403/429).',
          'Оцените актуальность сайта вручную в браузере.',
        ],
        pitchSuggestions: [
          'Telegram-бот для записи и уведомлений клиентам',
          'Интеграция CRM и онлайн-записи без переделки сайта',
        ],
        salesPitch: `Здравствуйте! Сайт «${lead.name}» закрыт защитой от автоматической проверки, поэтому предлагаю созвониться: могу оценить его вручную и показать, как усилить конверсию заявок.`,
        techSignals: signals,
        scannedAt,
      };
    }
    return {
      verdict: 'hot_outdated',
      verdictLabel: 'Сайт недоступен или отвечает с ошибкой',
      websiteScore: 2,
      designScore: 2,
      issues: [
        ...(signals?.redFlags ?? []),
        'Сайт не открывается или возвращает ошибку при запросе.',
      ].slice(0, 5),
      pitchSuggestions: [
        'Срочный аудит доступности и скорости сайта',
        'Перенос на быстрый хостинг и современная адаптивная вёрстка',
        'Онлайн-запись или квиз с отправкой заявок в Telegram',
      ],
      salesPitch: `Здравствуйте! Попытался открыть сайт «${lead.name}», но он не отвечает или возвращает ошибку — клиенты в этот момент не могут оставить заявку. Могу быстро восстановить доступ и собрать современный сайт с записью через Telegram.`,
      techSignals: signals,
      scannedAt,
    };
  }

  const idx = signals.modernIndex;
  const redFlagCount = signals.redFlags.length;
  const outdated = idx <= 5 || redFlagCount >= 2;

  const fontsBonus = signals.fonts.length > 0 ? 1 : 0;
  const featuresBonus = signals.layoutFeatures.length >= 3 ? 1 : 0;
  let designScore = Math.min(
    10,
    Math.max(1, idx + fontsBonus + featuresBonus - (redFlagCount >= 2 ? 1 : 0))
  );
  let websiteScore = idx;
  if (outdated) {
    websiteScore = Math.min(5, Math.max(1, websiteScore));
    designScore = Math.min(5, Math.max(1, designScore));
  } else {
    websiteScore = Math.max(6, Math.min(10, websiteScore));
    designScore = Math.max(6, Math.min(10, designScore));
  }

  const verdict: AuditVerdict = outdated ? 'hot_outdated' : 'modern_ok';
  const verdictLabel =
    verdict === 'modern_ok'
      ? websiteScore >= 8 && designScore >= 8
        ? 'Премиальный современный сайт'
        : 'Современный рабочий сайт'
      : designScore <= 4 && websiteScore <= 4
        ? 'Устаревший сайт и слабый дизайн'
        : 'Устаревший сайт и дизайн';

  const issues: string[] = [];
  if (outdated) {
    issues.push(...signals.redFlags);
    if (signals.widgets.length === 0) {
      issues.push('Не найдены удобные точки захвата заявок: онлайн-запись, формы или мессенджеры.');
    }
    if (issues.length === 0) {
      issues.push('Устаревшая визуальная иерархия и слабая адаптация под мобильные устройства.');
    }
  } else {
    if (signals.redFlags.length > 0) {
      issues.push(`Точечное замечание: ${signals.redFlags[0]}`);
    }
    if (signals.widgets.length === 0) {
      issues.push('Не найдены явные точки захвата заявок (онлайн-запись, формы, мессенджеры).');
    }
    if (issues.length === 0) {
      issues.push('Критичных технических проблем не выявлено — точки роста лежат в автоматизации заявок и аналитике.');
    }
  }

  const pitchSet = new Set<string>();
  if (outdated) {
    if (signals.redFlags.some((f) => /viewport|мобильн/i.test(f)) || !signals.hasViewportMeta) {
      pitchSet.add('Современный адаптивный редизайн под мобильные устройства');
    }
    pitchSet.add('Современный адаптивный редизайн с быстрым первым экраном и понятным оффером');
    pitchSet.add('Онлайн-запись или квиз-калькулятор с отправкой заявки в Telegram');
    pitchSet.add('Ускорение загрузки и локальное SEO: OpenStreetMap, 2ГИС, Яндекс Карты');
    if (signals.widgets.length === 0) {
      pitchSet.add('Подключение CRM и уведомлений о заявках в Telegram');
    }
  } else {
    pitchSet.add('Telegram-бот для мгновенной записи и напоминаний клиентам');
    pitchSet.add('Интеграция CRM и веб-аналитики для прозрачной воронки заявок');
    if (!signals.widgets.some((w) => /Онлайн-запись|Формы/i.test(w))) {
      pitchSet.add('Онлайн-запись или квиз-калькулятор стоимости поверх текущего сайта');
    } else {
      pitchSet.add('Автоматизация обработки заявок и напоминаний о визите');
    }
  }

  const strongBits = [
    signals.stack.length > 0 ? signals.stack.join(', ') : '',
    signals.fonts.length > 0 ? `кастомные шрифты (${signals.fonts.slice(0, 2).join(', ')})` : '',
    signals.layoutFeatures.length > 0 ? signals.layoutFeatures.slice(0, 2).join(', ') : '',
  ].filter(Boolean);
  const weakBits = signals.redFlags.slice(0, 2).join('; ');

  const salesPitch = outdated
    ? `Здравствуйте! Посмотрел сайт «${lead.name}» — в целом ниша сильная, но сайт устарел${weakBits ? `: ${weakBits.toLowerCase()}` : ' и теряет заявки с мобильных'}. Могу собрать современный быстрый сайт с понятным оффером, онлайн-записью и отправкой заявок в Telegram.`
    : `Здравствуйте! Посмотрел сайт «${lead.name}» — у вас аккуратный современный ресурс${strongBits.length > 0 ? ` (${strongBits.join(', ')})` : ''}. Могу помочь усилить конверсию: подключить Telegram-бота для записи, автоматизировать напоминания и связать формы с CRM.`;

  return {
    verdict,
    verdictLabel,
    websiteScore,
    designScore,
    issues: issues.slice(0, 5),
    pitchSuggestions: Array.from(pitchSet).slice(0, 4),
    salesPitch,
    techSignals: signals,
    scannedAt,
  };
}

interface LlmAuditPayload {
  description?: string;
  websiteUrl?: string | null;
  telegramHandle?: string | null;
  telegramUrl?: string | null;
  socialLinks?: unknown[];
  verdict?: string;
  verdictLabel?: string;
  websiteScore?: number;
  designScore?: number;
  issues?: unknown[];
  pitchSuggestions?: unknown[];
  salesPitch?: string;
}

function buildAuditPrompt(lead: BusinessLead, inspection?: DetailedSiteInspection): string {
  let signalsBlock = '';
  if (inspection) {
    const s = inspection.signals;
    signalsBlock = s.botProtected
      ? `\nОБЪЕКТИВНЫЕ СИГНАЛЫ САЙТА:\n- Доступ к прямому HTML ограничен защитой от ботов/WAF по адресу ${s.finalUrl || lead.websiteUrl}.\n- Защита от ботов НЕ означает, что сайт устарел: многие сильные бренды используют Cloudflare/WAF. Не занижай оценку только за блокировку.\n`
      : `\nОБЪЕКТИВНЫЕ ТЕХНИЧЕСКИЕ СИГНАЛЫ САЙТА (извлечены из живого HTML/CSS):
- Доступность: ${s.reachable ? `Да (${s.finalUrl})` : 'Нет / таймаут'}
- HTTPS / SSL: ${s.usesHttps ? 'Да' : 'НЕТ (HTTP)'}
- Мобильный viewport: ${s.hasViewportMeta ? 'Да' : 'НЕТ'}
- Определённый стек: ${s.stack.length > 0 ? s.stack.join(', ') : 'Кастомная вёрстка'}
- Кастомные веб-шрифты: ${s.fonts.length > 0 ? s.fonts.join(', ') : 'Системные / не найдены'}
- Современные фичи вёрстки/медиа: ${s.layoutFeatures.length > 0 ? s.layoutFeatures.join(', ') : 'Не обнаружены'}
- Виджеты/конверсия: ${s.widgets.length > 0 ? s.widgets.join(', ') : 'Не найдены'}
- Проблемы кода/дизайна: ${s.redFlags.length > 0 ? s.redFlags.join('; ') : 'Критичных устаревших паттернов не обнаружено'}
- Объективный технический индекс (1-10): ${s.modernIndex}/10
- Title: ${inspection.title || '—'}
- Заголовки H1-H3: ${inspection.headings.join(' | ') || '—'}
- Фрагмент текста страницы:\n${inspection.textSnippet || '—'}\n`;
  }

  return `Проанализируй бизнес и его сайт. Данные получены из OpenStreetMap и прямой проверки сайта.

Название: ${lead.name}
Категория: ${lead.category}
Адрес / город: ${lead.address || 'не указан'}
Текущий сайт: ${lead.websiteUrl || 'не указан'}
Ссылка на карточку OpenStreetMap: ${lead.mapUrl || 'не указана'}
${signalsBlock}
Правила:
1. Опирайся только на реальные сигналы выше и данные бизнеса. НЕ выдумывай контакты, Telegram, адреса или факты.
2. Не выдумывай «нет мобильной адаптации», «нет SSL» или «дизайн 2010-х», если сигналы прямо подтверждают обратное.
3. Шкала вердиктов и оценок:
   - "modern_ok" (оценки 6–10): аккуратный современный или рабочий адаптивный сайт с HTTPS, viewport, современной CSS-вёрсткой и понятным путём к заявке. Оценки 8–10 — премиальный современный сайт.
   - "hot_outdated" (оценки 1–5): реально устаревший или слабый сайт (табличная вёрстка, старый Bootstrap 2/3, WPBakery, нет HTTPS/viewport, системные шрифты, битый/недоступный сайт).
   - "no_website" (оценка 1/1): у бизнеса нет полноценного сайта, только соцсеть/справочник или сайта нет вообще.
4. "issues" — 2–4 честных наблюдения (ошибки, слабые места, недостающие точки захвата заявок).
5. "pitchSuggestions" — 3–4 конкретных предложения под нишу (редизайн, онлайн-запись, квиз, Telegram-бот, CRM, локальное SEO).
6. "salesPitch" — 3–4 живых предложения уважительного оффера на русском, соответствующих реальному уровню сайта.

Верни СТРОГО валидный JSON-объект без markdown:
{
  "description": "описание бизнеса на русском (2-3 предложения)",
  "websiteUrl": "текущий https URL сайта или null",
  "telegramHandle": "@username или null",
  "telegramUrl": "https://t.me/... или null",
  "socialLinks": ["https://..."],
  "verdict": "hot_outdated" | "no_website" | "modern_ok",
  "verdictLabel": "короткая подпись вердикта",
  "websiteScore": число от 1 до 10,
  "designScore": число от 1 до 10,
  "issues": ["пункт 1", "пункт 2"],
  "pitchSuggestions": ["идея 1", "идея 2", "идея 3"],
  "salesPitch": "готовый текст сообщения клиенту"
}`;
}

/**
 * Website audit + contact enrichment.
 * Always works locally via heuristics; if an OpenAI-compatible LLM is configured
 * via OPENAI_BASE_URL / OPENAI_API_KEY / OPENAI_MODEL it additionally enriches the result.
 */
async function auditAndEnrichLead(
  lead: BusinessLead,
  options?: { precomputedInspection?: DetailedSiteInspection }
): Promise<BusinessLead> {
  const hasUrl = isSafeHttpUrl(lead.websiteUrl);
  const hasRealWebsite = hasUrl && !isSocialOrDirectoryOnlyUrl(lead.websiteUrl);

  const inspection =
    options?.precomputedInspection ??
    (hasRealWebsite && lead.websiteUrl
      ? await inspectWebsiteSignals(lead.websiteUrl)
      : undefined);

  const heuristic = buildHeuristicAudit(lead, inspection);

  const llm = getLlmConfig();
  let parsed: LlmAuditPayload | null = null;
  if (llm) {
    try {
      const raw = await callLlmChat(llm, [
        {
          role: 'system',
          content:
            'Ты — ведущий арт-директор, UX-аудитор и техлид веб-студии. Отвечай строго валидным JSON без пояснений и markdown.',
        },
        { role: 'user', content: buildAuditPrompt(lead, inspection) },
      ]);
      parsed = extractJsonFromText<LlmAuditPayload | null>(raw, null);
    } catch (err) {
      console.warn('[LLM audit] fallback to local heuristics:', extractRawErrorMessage(err).slice(0, 180));
    }
  }

  let audit: WebsiteAudit = heuristic;
  let description = lead.description;
  let finalWebsiteUrl = inspection?.signals.finalUrl || lead.websiteUrl;
  let telegramHandle = lead.telegramHandle;
  let telegramUrl = lead.telegramUrl;
  let socialLinks = Array.from(
    new Set([...lead.socialLinks, ...(inspection?.extractedSocials ?? [])])
  );
  const extraLinks: GroundedLink[] = [];

  if (parsed) {
    if (typeof parsed.description === 'string' && parsed.description.trim()) {
      description = parsed.description.trim();
    }
    if (isSafeHttpUrl(parsed.websiteUrl)) {
      finalWebsiteUrl = parsed.websiteUrl;
    }

    const hasWebsiteNow =
      isSafeHttpUrl(finalWebsiteUrl) && !isSocialOrDirectoryOnlyUrl(finalWebsiteUrl);
    let verdict: AuditVerdict =
      parsed.verdict === 'modern_ok' ||
      parsed.verdict === 'no_website' ||
      parsed.verdict === 'hot_outdated'
        ? parsed.verdict
        : heuristic.verdict;
    let websiteScore = clampScore(parsed.websiteScore, heuristic.websiteScore);
    let designScore = clampScore(parsed.designScore, heuristic.designScore);

    if (!hasWebsiteNow && !hasRealWebsite) {
      verdict = 'no_website';
      websiteScore = 1;
      designScore = 1;
    } else if (inspection?.signals.botProtected) {
      verdict = 'modern_ok';
      websiteScore = Math.max(websiteScore, 7);
      designScore = Math.max(designScore, 7);
    } else if (inspection?.signals.reachable) {
      const idx = inspection.signals.modernIndex;
      const redFlagCount = inspection.signals.redFlags.length;
      if (idx >= 8 && redFlagCount === 0) {
        websiteScore = Math.max(websiteScore, 8);
        designScore = Math.max(designScore, 7);
        verdict = 'modern_ok';
      } else if (idx >= 7 && redFlagCount === 0 && websiteScore <= 5 && designScore <= 5) {
        websiteScore = Math.max(websiteScore, 7);
        designScore = Math.max(designScore, 7);
        verdict = 'modern_ok';
      } else if (redFlagCount >= 2 || idx <= 4) {
        websiteScore = Math.min(websiteScore, 5);
        designScore = Math.min(designScore, 5);
        verdict = 'hot_outdated';
      }
    } else if (heuristic.verdict === 'hot_outdated' && inspection) {
      verdict = 'hot_outdated';
    }

    if (websiteScore <= 5 || designScore <= 5) {
      if (verdict !== 'no_website') verdict = 'hot_outdated';
    } else if (websiteScore >= 7 && designScore >= 7) {
      verdict = 'modern_ok';
    }

    const defaultVerdictLabel =
      verdict === 'no_website'
        ? 'Нет полноценного сайта'
        : verdict === 'modern_ok'
          ? websiteScore >= 8 && designScore >= 8
            ? 'Премиальный современный сайт'
            : 'Современный рабочий сайт'
          : designScore <= 4 && websiteScore <= 4
            ? 'Устаревший сайт и слабый дизайн'
            : designScore <= 5
              ? 'Слабый устаревший дизайн'
              : 'Устаревший сайт';

    let verdictLabel =
      typeof parsed.verdictLabel === 'string' && parsed.verdictLabel.trim()
        ? parsed.verdictLabel.trim()
        : defaultVerdictLabel;
    if (verdict === 'modern_ok' && /устарев|слаб/i.test(verdictLabel)) {
      verdictLabel = defaultVerdictLabel;
    } else if (verdict === 'hot_outdated' && /премиальн|современ/i.test(verdictLabel)) {
      verdictLabel = defaultVerdictLabel;
    }

    const llmIssues = Array.isArray(parsed.issues)
      ? parsed.issues.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 6)
      : [];
    const llmPitch = Array.isArray(parsed.pitchSuggestions)
      ? parsed.pitchSuggestions
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .slice(0, 6)
      : [];
    const salesPitch =
      typeof parsed.salesPitch === 'string' && parsed.salesPitch.trim()
        ? parsed.salesPitch.trim()
        : heuristic.salesPitch;

    audit = {
      verdict,
      verdictLabel,
      websiteScore,
      designScore,
      issues: llmIssues.length > 0 ? llmIssues : heuristic.issues,
      pitchSuggestions: llmPitch.length > 0 ? llmPitch : heuristic.pitchSuggestions,
      salesPitch,
      techSignals: inspection?.signals ?? lead.techSignals,
      scannedAt: new Date().toISOString(),
    };

    const parsedSocials = Array.isArray(parsed.socialLinks)
      ? parsed.socialLinks.filter((u): u is string => isSafeHttpUrl(u))
      : [];
    socialLinks = Array.from(
      new Set([
        ...lead.socialLinks,
        ...parsedSocials,
        ...(inspection?.extractedSocials ?? []),
      ])
    );

    const tg = normalizeTelegram(
      parsed.telegramUrl ||
        parsed.telegramHandle ||
        inspection?.extractedTelegram?.telegramUrl ||
        inspection?.extractedTelegram?.telegramHandle ||
        lead.telegramUrl ||
        lead.telegramHandle
    );
    telegramHandle = tg.telegramHandle ?? lead.telegramHandle;
    telegramUrl = tg.telegramUrl ?? lead.telegramUrl;
  } else {
    const tg = normalizeTelegram(
      inspection?.extractedTelegram?.telegramUrl ||
        inspection?.extractedTelegram?.telegramHandle ||
        lead.telegramUrl ||
        lead.telegramHandle
    );
    telegramHandle = tg.telegramHandle ?? lead.telegramHandle;
    telegramUrl = tg.telegramUrl ?? lead.telegramUrl;
  }

  if (finalWebsiteUrl && isSafeHttpUrl(finalWebsiteUrl) && finalWebsiteUrl !== lead.websiteUrl) {
    if (!extraLinks.some((l) => l.url === finalWebsiteUrl)) {
      extraLinks.push({
        title: 'Сайт компании',
        url: finalWebsiteUrl,
        kind: /t\.me|telegram\.me/i.test(finalWebsiteUrl) ? 'telegram' : 'web',
      });
    }
  }

  const mergedSourceLinks = [...lead.sourceLinks];
  for (const gl of extraLinks) {
    if (!mergedSourceLinks.some((s) => s.url === gl.url)) mergedSourceLinks.push(gl);
  }
  if (telegramUrl && !mergedSourceLinks.some((s) => s.url === telegramUrl)) {
    mergedSourceLinks.unshift({
      title: `Telegram ${telegramHandle || ''}`.trim(),
      url: telegramUrl,
      kind: 'telegram',
    });
  }

  return {
    ...lead,
    description,
    websiteUrl: finalWebsiteUrl,
    telegramHandle,
    telegramUrl,
    socialLinks,
    sourceLinks: mergedSourceLinks,
    techSignals: inspection?.signals ?? lead.techSignals,
    audit,
    enriched: true,
  };
}

function passesQualityFilter(
  lead: BusinessLead,
  qualityFilter: AutopilotQualityFilter
): boolean {
  if (qualityFilter === 'all') return true;
  const verdict = lead.audit?.verdict;
  // Never keep confirmed good/modern sites in the lead feed
  if (verdict === 'modern_ok') return false;
  if (qualityFilter === 'weak_only') {
    if (verdict) return verdict === 'hot_outdated';
    // Unscanned fallback (only kept when AI is temporarily unavailable and site isn't modern)
    return isSafeHttpUrl(lead.websiteUrl) && !isClearlyModernSite(lead.techSignals);
  }
  // 'weak_or_none'
  if (verdict) return verdict === 'hot_outdated' || verdict === 'no_website';
  return !isClearlyModernSite(lead.techSignals);
}

function getBaseAppUrl(req?: express.Request): string {
  const configured = process.env.APP_URL;
  if (configured && configured !== 'MY_APP_URL' && isSafeHttpUrl(configured)) {
    return configured.replace(/\/+$/, '');
  }
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
    return `${proto}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

async function sendLeadToTelegram(
  lead: BusinessLead,
  appBaseUrl: string,
  overrideChatId?: string
): Promise<{ ok: boolean; error?: string }> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = (overrideChatId?.trim() || process.env.TELEGRAM_CHAT_ID?.trim()) ?? '';

  if (!botToken) {
    return { ok: false, error: 'На сервере не задан TELEGRAM_BOT_TOKEN.' };
  }
  if (!chatId) {
    return { ok: false, error: 'Не указан TELEGRAM_CHAT_ID (куда присылать ссылки).' };
  }

  const cardUrl = `${appBaseUrl}/business/${lead.id}`;
  const auditSummary = lead.audit
    ? `Аудит: ${lead.audit.verdictLabel} (Сайт ${lead.audit.websiteScore}/10 · Дизайн ${lead.audit.designScore}/10)`
    : '';
  const topSuggestion = lead.audit?.pitchSuggestions?.[0]
    ? `Что добавить: ${lead.audit.pitchSuggestions[0]}`
    : '';

  const lines = [
    `📌 *${lead.name.replace(/[*_`[\]]/g, '')}*`,
    `Ниша: ${lead.category}${lead.autoPickedCity ? ` · ${lead.autoPickedCity}` : ''}`,
    auditSummary,
    topSuggestion,
    lead.websiteUrl ? `Их сайт: ${lead.websiteUrl}` : '',
    lead.telegramUrl ? `Telegram бизнеса: ${lead.telegramUrl}` : '',
    `Разбор и оффер в LeadRadar: ${cardUrl}`,
  ].filter(Boolean);

  const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: lines.join('\n'),
      parse_mode: 'Markdown',
      disable_web_page_preview: false,
    }),
  });

  if (!tgRes.ok) {
    const errText = await tgRes.text();
    return { ok: false, error: `Ошибка Telegram Bot API (${tgRes.status}): ${errText}` };
  }

  return { ok: true };
}

function pickNextCityAndNiche(config: AutopilotConfig): {
  city: string;
  country?: string;
  regionCode?: string;
  niche: string;
} {
  const customNiches = config.niches
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const nichePool = customNiches.length > 0 ? customNiches : FALLBACK_NICHES;
  const recentVisited = new Set(config.visitedCities.slice(-30).map((c) => c.toLowerCase()));

  if (config.region === 'custom') {
    const customList = config.customCities
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (customList.length > 0) {
      const unvisited = customList.filter((c) => !recentVisited.has(c.toLowerCase()));
      const pool = unvisited.length > 0 ? unvisited : customList;
      return {
        city: pool[Math.floor(Math.random() * pool.length)],
        niche: nichePool[Math.floor(Math.random() * nichePool.length)],
      };
    }
  }

  const effectiveRegion = config.region === 'custom' ? 'world' : config.region;
  const fallbackPool = REGION_CITY_PROFILES[effectiveRegion];
  const unvisitedFallback = fallbackPool.filter(
    (item) => !recentVisited.has(item.city.toLowerCase())
  );
  const pool = unvisitedFallback.length > 0 ? unvisitedFallback : fallbackPool;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  return {
    city: chosen.city,
    country: chosen.country,
    regionCode: chosen.regionCode,
    niche: nichePool[Math.floor(Math.random() * nichePool.length)],
  };
}

let autopilotRunningLock = false;
let autopilotLockStartedAt = 0;

function leadDedupKey(lead: BusinessLead): string {
  if (lead.placeId) return `place:${lead.placeId}`;
  if (lead.origin === 'telegram') {
    if (lead.telegramHandle) return `tg:${lead.telegramHandle.toLowerCase()}`;
    if (lead.telegramUrl) return `tgurl:${lead.telegramUrl.toLowerCase()}`;
    if (isSafeHttpUrl(lead.websiteUrl)) {
      try {
        const u = new URL(lead.websiteUrl);
        return `web:${u.hostname.replace(/^www\./, '').toLowerCase()}`;
      } catch {
        // ignore malformed URL
      }
    }
  }
  return `${lead.origin}:${lead.name.toLowerCase().trim()}`;
}

async function runAutopilotCycle(
  appBaseUrl: string
): Promise<{
  scannedCount: number;
  addedCount: number;
  city: string;
  niche: string;
  error?: string;
  config: AutopilotConfig;
  leads: BusinessLead[];
}> {
  if (autopilotRunningLock && Date.now() - autopilotLockStartedAt < 90_000) {
    const currentConfig = await readAutopilot();
    const currentLeads = await readLeads();
    return {
      scannedCount: 0,
      addedCount: 0,
      city: currentConfig.lastCity || '',
      niche: currentConfig.lastNiche || '',
      config: currentConfig,
      leads: currentLeads,
    };
  }

  autopilotRunningLock = true;
  autopilotLockStartedAt = Date.now();
  let config = await readAutopilot();
  config = { ...config, isRunning: true, lastError: undefined };
  await writeAutopilot(config);
  broadcastEvent('autopilot', config);

  let city = '';
  let niche = '';
  let scannedCount = 0;

  try {
    const existing = await readLeads();
    const existingKeys = new Set(existing.map(leadDedupKey));

    let candidatePairs: CandidateInspectionPair[] = [];
    let skippedModernCount = 0;
    let searchError: string | undefined;
    const triedCities = new Set<string>(config.visitedCities);
    const allowedCountries =
      config.region !== 'world' && config.region !== 'custom'
        ? REGION_ALLOWED_COUNTRIES[config.region]
        : undefined;

    // Try up to 2 cities if the first city has no fresh weak-site candidates
    for (let attempt = 0; attempt < 2; attempt++) {
      const picked = pickNextCityAndNiche({
        ...config,
        visitedCities: Array.from(triedCities),
      });
      city = picked.city;
      niche = picked.niche;
      triedCities.add(city);
      const query = picked.country
        ? `${niche} ${picked.city} ${picked.country}`
        : `${niche} ${picked.city}`;

      const osmResult = await searchOsmBusinesses(query, 10, {
        discoveredBy: 'autopilot',
        autoPickedCity: city,
        region: config.region,
        regionCode: picked.regionCode,
        allowedCountries,
        cityHint: picked.city,
        countryHint: picked.country,
      });
      if (osmResult.error) {
        searchError = osmResult.error;
      }

      const newCandidates = osmResult.leads.filter(
        (lead) => !existingKeys.has(leadDedupKey(lead))
      );

      const basePool =
        config.qualityFilter === 'weak_only'
          ? newCandidates.filter((l) => isSafeHttpUrl(l.websiteUrl))
          : newCandidates;

      if (basePool.length > 0) {
        const pre = await preInspectCandidates(basePool, config.qualityFilter);
        skippedModernCount += pre.skippedModernCount;
        if (pre.selected.length > 0) {
          candidatePairs = pre.selected;
          break;
        }
      }
    }

    const toAudit = candidatePairs.slice(0, 3);
    scannedCount = toAudit.length + skippedModernCount;

    const auditedLeads: BusinessLead[] = [];
    for (const pair of toAudit) {
      try {
        const audited = await auditAndEnrichLead(pair.lead, {
          precomputedInspection: pair.inspection,
        });
        auditedLeads.push(audited);
      } catch (err) {
        searchError = searchError || extractRawErrorMessage(err);
        auditedLeads.push(pair.lead);
      }
    }

    const qualifiedLeads = auditedLeads.filter((lead) =>
      lead.audit
        ? passesQualityFilter(lead, config.qualityFilter)
        : !isClearlyModernSite(lead.techSignals)
    );

    if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
      for (const lead of qualifiedLeads.slice(0, 3)) {
        const sent = await sendLeadToTelegram(lead, appBaseUrl);
        if (sent.ok) {
          lead.sentToTelegramAt = new Date().toISOString();
        }
      }
    }

    const cleanedExisting = existing.filter(
      (lead) => Boolean(lead.isFavorite) || lead.audit?.verdict !== 'modern_ok'
    );
    const updatedLeads = mergeAndTrimLeads(qualifiedLeads, cleanedExisting, 250);
    await writeLeads(updatedLeads);

    const nowMs = Date.now();
    const intervalMs = Math.max(1, config.intervalMinutes) * 60 * 1000;
    const nextVisited = Array.from(new Set([...config.visitedCities, city])).slice(-60);
    config = {
      ...config,
      isRunning: false,
      visitedCities: nextVisited,
      lastRunAt: new Date(nowMs).toISOString(),
      nextRunAt: config.enabled ? new Date(nowMs + intervalMs).toISOString() : undefined,
      lastCity: city,
      lastNiche: niche,
      lastScannedCount: auditedLeads.length,
      lastAddedCount: qualifiedLeads.length,
      lastError: searchError,
    };

    await writeAutopilot(config);
    broadcastEvent('autopilot', config);
    broadcastEvent('leads', {
      leads: updatedLeads,
      addedCount: qualifiedLeads.length,
      scannedCount: auditedLeads.length,
      city,
      niche,
    });

    return {
      scannedCount: auditedLeads.length,
      addedCount: qualifiedLeads.length,
      city,
      niche,
      error: config.lastError,
      config,
      leads: updatedLeads,
    };
  } catch (err) {
    const errMsg = extractRawErrorMessage(err);
    config = {
      ...config,
      isRunning: false,
      lastRunAt: new Date().toISOString(),
      nextRunAt: config.enabled
        ? new Date(Date.now() + Math.max(1, config.intervalMinutes) * 60 * 1000).toISOString()
        : undefined,
      lastError: errMsg,
    };
    await writeAutopilot(config);
    broadcastEvent('autopilot', config);
    const currentLeads = await readLeads();
    return {
      scannedCount,
      addedCount: 0,
      city,
      niche,
      error: config.lastError,
      config,
      leads: currentLeads,
    };
  } finally {
    autopilotRunningLock = false;
  }
}

async function startServer(): Promise<void> {
  const bootAutopilot = await readAutopilot();
  if (bootAutopilot.isRunning) {
    await writeAutopilot({ ...bootAutopilot, isRunning: false });
  }
  const bootLeads = await readLeads();
  const prunedBootLeads = bootLeads.filter(
    (lead) => Boolean(lead.isFavorite) || lead.audit?.verdict !== 'modern_ok'
  );
  if (prunedBootLeads.length !== bootLeads.length) {
    await writeLeads(prunedBootLeads);
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('event: connected\ndata: {}\n\n');
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/capabilities', (req, res) => {
    const llm = getLlmConfig();
    res.json({
      llmConfigured: Boolean(llm),
      llmModel: llm?.model,
      telegramBotConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      appUrl: getBaseAppUrl(req),
    });
  });
  app.get('/api/autopilot', async (_req, res) => {
    const config = await readAutopilot();
    res.json({ config });
  });

  app.post('/api/autopilot', async (req, res) => {
    try {
      const body = (req.body || {}) as Partial<AutopilotConfig>;
      const prev = await readAutopilot();

      const validRegions: AutopilotRegion[] = ['world', 'cis', 'europe', 'americas', 'custom'];
      const region: AutopilotRegion = validRegions.includes(body.region as AutopilotRegion)
        ? (body.region as AutopilotRegion)
        : prev.region;

      const validFilters: AutopilotQualityFilter[] = ['weak_only', 'weak_or_none', 'all'];
      const qualityFilter: AutopilotQualityFilter = validFilters.includes(
        body.qualityFilter as AutopilotQualityFilter
      )
        ? (body.qualityFilter as AutopilotQualityFilter)
        : prev.qualityFilter;

      const intervalMinutes =
        typeof body.intervalMinutes === 'number' &&
        Number.isFinite(body.intervalMinutes) &&
        body.intervalMinutes >= 1 &&
        body.intervalMinutes <= 1440
          ? Math.round(body.intervalMinutes)
          : prev.intervalMinutes;

      const enabled = typeof body.enabled === 'boolean' ? body.enabled : prev.enabled;
      const customCities =
        typeof body.customCities === 'string' ? body.customCities.slice(0, 500) : prev.customCities;
      const niches = typeof body.niches === 'string' ? body.niches.slice(0, 500) : prev.niches;
      const autoEnrich = typeof body.autoEnrich === 'boolean' ? body.autoEnrich : prev.autoEnrich;

      const nextRunAt = enabled
        ? new Date(Date.now() + intervalMinutes * 60 * 1000).toISOString()
        : undefined;

      const regionChanged = region !== prev.region;

      const updated: AutopilotConfig = {
        ...prev,
        enabled,
        intervalMinutes,
        region,
        customCities,
        niches,
        qualityFilter,
        autoEnrich,
        visitedCities: regionChanged ? [] : prev.visitedCities,
        nextRunAt,
        lastError: enabled ? undefined : prev.lastError,
      };

      await writeAutopilot(updated);
      broadcastEvent('autopilot', updated);

      if (enabled && (!prev.enabled || regionChanged) && !autopilotRunningLock) {
        const baseUrl = getBaseAppUrl(req);
        void runAutopilotCycle(baseUrl);
      }

      res.json({ config: updated });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось обновить настройки автопилота.',
      });
    }
  });

  app.post('/api/autopilot/run-now', async (req, res) => {
    const result = await runAutopilotCycle(getBaseAppUrl(req));
    res.json(result);
  });

  app.post('/api/feed/refresh', async (req, res) => {
    const result = await runAutopilotCycle(getBaseAppUrl(req));
    res.json(result);
  });

  app.get('/api/businesses', async (_req, res) => {
    try {
      const leads = await readLeads();
      res.json({ leads });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось загрузить ленту.' });
    }
  });

  app.get('/api/businesses/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const leads = await readLeads();
      const lead = leads.find((item) => item.id === id);
      if (!lead) {
        res.status(404).json({ error: 'Бизнес не найден.' });
        return;
      }
      res.json({ lead });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка загрузки карточки.' });
    }
  });

  app.post('/api/search', async (req, res) => {
    try {
      const body = req.body as {
        query?: unknown;
        source?: unknown;
        limit?: unknown;
        qualityFilter?: unknown;
        autoSendTelegram?: unknown;
        region?: unknown;
      };

      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (!query || query.length > 200) {
        res.status(400).json({ error: 'Введите корректный поисковый запрос (до 200 символов).' });
        return;
      }

      const source: SearchSource =
        body.source === 'both' || body.source === 'telegram' || body.source === 'osm'
          ? body.source
          : body.source === 'maps'
            ? 'osm'
            : 'osm';
      const limit =
        typeof body.limit === 'number' && Number.isFinite(body.limit)
          ? Math.min(20, Math.max(1, Math.round(body.limit)))
          : 6;
      const validFilters: AutopilotQualityFilter[] = ['weak_only', 'weak_or_none', 'all'];
      const qualityFilter: AutopilotQualityFilter = validFilters.includes(
        body.qualityFilter as AutopilotQualityFilter
      )
        ? (body.qualityFilter as AutopilotQualityFilter)
        : 'weak_or_none';
      const validRegions: AutopilotRegion[] = ['world', 'cis', 'europe', 'americas', 'custom'];
      const searchRegion: AutopilotRegion = validRegions.includes(body.region as AutopilotRegion)
        ? (body.region as AutopilotRegion)
        : 'world';
      const allowedCountries =
        searchRegion !== 'world' && searchRegion !== 'custom'
          ? REGION_ALLOWED_COUNTRIES[searchRegion]
          : undefined;
      const autoSendTelegram = Boolean(body.autoSendTelegram);

      const foundLeads: BusinessLead[] = [];
      const warnings: string[] = [];

      if (source === 'osm' || source === 'both') {
        const osmResult = await searchOsmBusinesses(query, limit, {
          discoveredBy: 'manual',
          region: searchRegion,
          allowedCountries,
        });
        if (osmResult.leads.length > 0) {
          foundLeads.push(...osmResult.leads);
        } else if (osmResult.rawCount > 0 && allowedCountries) {
          warnings.push(
            'Найденные на карте компании находятся вне выбранного гео-профиля и были отфильтрованы. Укажите город из выбранного региона или переключите профиль на «Весь мир».'
          );
        } else if (osmResult.error) {
          warnings.push(osmResult.error);
        }
      }

      if (source === 'telegram' || source === 'both') {
        try {
          const tgResult = await searchTelegramViaWeb(query, limit);
          foundLeads.push(...tgResult.leads);
          if (tgResult.warning) warnings.push(tgResult.warning);
        } catch (err) {
          warnings.push(`Ошибка поиска по Telegram / вебу: ${extractRawErrorMessage(err)}`);
        }
      }

      // When searching "everywhere", avoid stacking Telegram/web leads on top of OSM leads
      // if OSM already produced full results — keep the best mix, but still include any
      // Telegram channels discovered.
      const existing = await readLeads();
      const existingKeys = new Set(existing.map(leadDedupKey));

      const freshCandidates: BusinessLead[] = [];
      for (const lead of foundLeads) {
        const key = leadDedupKey(lead);
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          freshCandidates.push(lead);
        }
      }

      const baseCandidates =
        qualityFilter === 'weak_only'
          ? freshCandidates.filter((l) => isSafeHttpUrl(l.websiteUrl))
          : freshCandidates;

      const pre = await preInspectCandidates(baseCandidates, qualityFilter);
      const toScan = pre.selected.slice(0, Math.min(limit, 8));

      const scannedLeads: BusinessLead[] = [];
      for (const pair of toScan) {
        try {
          const audited = await auditAndEnrichLead(pair.lead, {
            precomputedInspection: pair.inspection,
          });
          scannedLeads.push(audited);
        } catch (err) {
          warnings.push(`Не удалось выполнить аудит: ${extractRawErrorMessage(err)}`);
          scannedLeads.push(pair.lead);
        }
      }

      const qualified = scannedLeads.filter((lead) => passesQualityFilter(lead, qualityFilter));

      if (autoSendTelegram && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
        const baseUrl = getBaseAppUrl(req);
        for (const lead of qualified.slice(0, 3)) {
          const sent = await sendLeadToTelegram(lead, baseUrl);
          if (sent.ok) {
            lead.sentToTelegramAt = new Date().toISOString();
          }
        }
      }

      const cleanedExisting = existing.filter(
        (lead) => Boolean(lead.isFavorite) || lead.audit?.verdict !== 'modern_ok'
      );
      const updatedLeads = mergeAndTrimLeads(qualified, cleanedExisting, 250);
      await writeLeads(updatedLeads);
      broadcastEvent('leads', { leads: updatedLeads, addedCount: qualified.length });

      if (
        (toScan.length > 0 || pre.skippedModernCount > 0) &&
        qualified.length === 0 &&
        qualityFilter !== 'all'
      ) {
        warnings.push(
          `Проверено ${toScan.length + pre.skippedModernCount} компаний, но у всех найдены хорошие современные сайты — в ленту они не добавлялись. Попробуйте другой город или нишу.`
        );
      }

      res.json({
        scannedCount: toScan.length + pre.skippedModernCount,
        addedCount: qualified.length,
        newLeads: qualified,
        leads: updatedLeads,
        warnings,
      });
    } catch (err) {
      res.status(500).json({
        error: extractRawErrorMessage(err),
      });
    }
  });

  app.post('/api/businesses/:id/audit', async (req, res) => {
    try {
      const { id } = req.params;
      const leads = await readLeads();
      const index = leads.findIndex((item) => item.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Бизнес не найден.' });
        return;
      }

      const audited = await auditAndEnrichLead(leads[index]);
      const removedFromFeed =
        audited.audit?.verdict === 'modern_ok' && !Boolean(audited.isFavorite);
      const nextLeads = removedFromFeed
        ? leads.filter((item) => item.id !== id)
        : leads.map((item, i) => (i === index ? audited : item));

      await writeLeads(nextLeads);
      broadcastEvent('leads', { leads: nextLeads });

      res.json({ lead: audited, removedFromFeed });
    } catch (err) {
      res.status(500).json({
        error: extractRawErrorMessage(err),
      });
    }
  });

  // Alias /enrich to the unified audit + enrich pipeline
  app.post('/api/businesses/:id/enrich', async (req, res) => {
    try {
      const { id } = req.params;
      const leads = await readLeads();
      const index = leads.findIndex((item) => item.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Бизнес не найден.' });
        return;
      }

      const audited = await auditAndEnrichLead(leads[index]);
      const removedFromFeed =
        audited.audit?.verdict === 'modern_ok' && !Boolean(audited.isFavorite);
      const nextLeads = removedFromFeed
        ? leads.filter((item) => item.id !== id)
        : leads.map((item, i) => (i === index ? audited : item));

      await writeLeads(nextLeads);
      broadcastEvent('leads', { leads: nextLeads });

      res.json({ lead: audited, removedFromFeed });
    } catch (err) {
      res.status(500).json({
        error: extractRawErrorMessage(err),
      });
    }
  });

  app.post('/api/businesses/:id/send-telegram', async (req, res) => {
    try {
      const { id } = req.params;
      const body = (req.body || {}) as { chatId?: unknown };
      const overrideChatId = typeof body.chatId === 'string' ? body.chatId : undefined;

      const leads = await readLeads();
      const index = leads.findIndex((item) => item.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Бизнес не найден.' });
        return;
      }

      const result = await sendLeadToTelegram(leads[index], getBaseAppUrl(req), overrideChatId);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      leads[index] = { ...leads[index], sentToTelegramAt: new Date().toISOString() };
      await writeLeads(leads);
      res.json({ ok: true, lead: leads[index] });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось отправить ссылку в Telegram.',
      });
    }
  });

  app.post('/api/businesses/:id/favorite', async (req, res) => {
    try {
      const { id } = req.params;
      const body = (req.body || {}) as { isFavorite?: unknown; lead?: BusinessLead };
      const leads = await readLeads();
      const index = leads.findIndex((item) => item.id === id);

      if (index === -1) {
        if (body.lead && body.lead.id === id) {
          const favLead: BusinessLead = {
            ...body.lead,
            isFavorite: true,
            favoritedAt: new Date().toISOString(),
          };
          const next = [favLead, ...leads];
          await writeLeads(next);
          broadcastEvent('leads', { leads: next });
          res.json({ lead: favLead, leads: next });
          return;
        }
        res.status(404).json({ error: 'Бизнес не найден.' });
        return;
      }

      const nextFavorite =
        typeof body.isFavorite === 'boolean' ? body.isFavorite : !Boolean(leads[index].isFavorite);

      const updatedLead: BusinessLead = {
        ...leads[index],
        isFavorite: nextFavorite,
        favoritedAt: nextFavorite ? new Date().toISOString() : undefined,
      };
      const shouldDropGoodSite = !nextFavorite && updatedLead.audit?.verdict === 'modern_ok';
      const nextLeads = shouldDropGoodSite
        ? leads.filter((item) => item.id !== id)
        : leads.map((item, i) => (i === index ? updatedLead : item));

      await writeLeads(nextLeads);
      broadcastEvent('leads', { leads: nextLeads });

      res.json({ lead: updatedLead, leads: nextLeads });
    } catch {
      res.status(500).json({ error: 'Не удалось обновить избранное.' });
    }
  });

  app.delete('/api/businesses/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const leads = await readLeads();
      const next = leads.filter((item) => item.id !== id);
      await writeLeads(next);
      res.json({ leads: next });
    } catch {
      res.status(500).json({ error: 'Ошибка удаления записи.' });
    }
  });

  app.delete('/api/businesses', async (_req, res) => {
    try {
      const leads = await readLeads();
      const remainingFavorites = leads.filter((item) => Boolean(item.isFavorite));
      await writeLeads(remainingFavorites);
      broadcastEvent('leads', { leads: remainingFavorites });
      res.json({
        leads: remainingFavorites,
        keptFavoritesCount: remainingFavorites.length,
      });
    } catch {
      res.status(500).json({ error: 'Ошибка очистки ленты.' });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  setInterval(() => {
    void (async () => {
      if (autopilotRunningLock) return;
      const cfg = await readAutopilot();
      if (!cfg.enabled || cfg.isRunning) return;
      const dueAt = cfg.nextRunAt ? Date.parse(cfg.nextRunAt) : 0;
      if (Date.now() >= dueAt) {
        await runAutopilotCycle(getBaseAppUrl());
      }
    })();
  }, 15000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LeadRadar server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
