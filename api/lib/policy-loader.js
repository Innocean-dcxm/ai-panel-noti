/**
 * Policy Loader
 * ----------------------------------------------------------------
 * server.js 의 하드코딩 데이터를 외부 JSON 파일로 캐탈로그화한 뒤,
 * 서버가 시작될 때 로딩하고 필요 시 hot-reload 하는 로더.
 *
 * 사용법:
 *   const policyLoader = require('./lib/policy-loader');
 *   const channels = policyLoader.getChannels();
 *   const products = policyLoader.getProducts();
 *   await policyLoader.reload();          // 파일 변경 후 강제 재로드
 *
 * 정책 파일 위치:
 *   api/data/policies/*.json
 */

const fs = require("fs");
const path = require("path");

const POLICY_DIR = path.join(__dirname, "..", "data", "policies");

const POLICY_FILES = {
  channels: "channels.json",
  products: "products.json",
  regions: "regions.json",
  seasons: "seasons.json",
  personaNamePools: "persona-name-pools.json",
  intentKeywords: "intent-keywords.json",
  campaignThemes: "campaign-themes.json",
  templateNaming: "template-naming.json",
  personasLibrary: "personas-library.json",
  brandGuidelines: "brand-guidelines.json",
};

// v1.4: 브랜드홈 이미지/슬로건 카탈로그 (data/brand-assets/)
const BRAND_ASSETS_DIR = path.join(__dirname, "..", "data", "brand-assets");
const BRAND_ASSETS_FILE = "brand-assets.json";

const cache = {};
let loadedAt = null;

function readJsonSync(filename) {
  const fullPath = path.join(POLICY_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    console.warn(`[policy-loader] Missing policy file: ${fullPath}`);
    return null;
  }
  try {
    const raw = fs.readFileSync(fullPath, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[policy-loader] Failed to parse ${filename}:`, err.message);
    return null;
  }
}

function readBrandAssetsSync() {
  const fullPath = path.join(BRAND_ASSETS_DIR, BRAND_ASSETS_FILE);
  if (!fs.existsSync(fullPath)) {
    console.warn(`[policy-loader] Missing brand-assets file: ${fullPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(fullPath, "utf-8"));
  } catch (err) {
    console.error(`[policy-loader] Failed to parse brand-assets:`, err.message);
    return null;
  }
}

function loadAll() {
  Object.entries(POLICY_FILES).forEach(([key, filename]) => {
    cache[key] = readJsonSync(filename);
  });
  cache.brandAssets = readBrandAssetsSync();
  loadedAt = new Date().toISOString();
  console.log(`[policy-loader] Loaded ${Object.keys(POLICY_FILES).length} policies + brand-assets at ${loadedAt}`);
}

/* -------------------- Public API -------------------- */

function getChannels(enabledOnly = true) {
  const data = cache.channels?.channels || [];
  return enabledOnly ? data.filter((c) => c.enabled !== false) : data;
}

function getChannel(id) {
  return getChannels(false).find((c) => c.id === id) || null;
}

function getProducts(enabledOnly = true) {
  const data = cache.products?.products || [];
  return enabledOnly ? data.filter((p) => p.enabled !== false) : data;
}

function getGenericProductTerms() {
  return cache.products?.genericTerms || [];
}

function getProductAliases() {
  const list = [];
  getProducts().forEach((p) => {
    (p.aliases || []).forEach((a) => list.push({ alias: a.toLowerCase(), id: p.id, name: p.name }));
  });
  getGenericProductTerms().forEach((g) => {
    (g.aliases || []).forEach((a) => list.push({ alias: a.toLowerCase(), id: g.id, name: g.id }));
  });
  return list;
}

function getRegions(enabledOnly = true) {
  const data = cache.regions?.regions || [];
  return enabledOnly ? data.filter((r) => r.enabled !== false) : data;
}

function getRegionConfidenceRules() {
  return cache.regions?.confidenceRules || {};
}

// v1.4(기획서 §3.1): 국가별 Persona/Marketing Context 해석
// regionId + 선택적 countryCode로 region.marketingContext에 countryOverrides 병합
function getMarketingContext(regionId, countryCode) {
  const regions = getRegions(false);
  const region =
    regions.find((r) => r.id === regionId) ||
    regions.find((r) => (r.countries || []).includes(String(countryCode || "").toUpperCase())) ||
    regions.find((r) => r.isFallback) ||
    null;
  if (!region) return null;

  const base = region.marketingContext || {};
  const cc = String(countryCode || "").toUpperCase();
  const override = (region.countryOverrides && region.countryOverrides[cc]) || {};

  return {
    regionId: region.id,
    country: cc || null,
    displayName: override.displayName || region.displayName?.ko || region.id,
    tone: override.tone || base.tone || "",
    privacy: override.privacy || base.privacy || "",
    communication: override.communication || base.communication || "",
    interests: override.interests || base.interests || [],
    channelPreference: override.channelPreference || base.channelPreference || [],
  };
}

function getSeasons() {
  return cache.seasons?.seasons || [];
}

function getSeasonByMonth(month) {
  const seasons = getSeasons();
  return seasons.find((s) => (s.months || []).includes(month)) || null;
}

function getPersonaNamePool(regionId) {
  const pools = cache.personaNamePools?.pools || {};
  return pools[regionId]?.names || pools.global?.names || [];
}

function getIntentKeywords(intentId) {
  return cache.intentKeywords?.intents?.[intentId]?.keywords || [];
}

function getAllIntents() {
  return cache.intentKeywords?.intents || {};
}

function getOrdinalPatterns() {
  return cache.intentKeywords?.ordinalPatterns || [];
}

function getPersonaHeuristics() {
  return cache.intentKeywords?.personaHeuristics || [];
}

function getCampaignThemes(enabledOnly = true) {
  const data = cache.campaignThemes?.themes || [];
  return enabledOnly ? data.filter((t) => t.enabled !== false) : data;
}

function getCampaignTheme(channel, season) {
  const themes = getCampaignThemes();
  return (
    themes.find((t) => t.channel === channel && t.season === season) ||
    themes.find((t) => t.channel === channel && t.season === "*") ||
    null
  );
}

function getObjectives() {
  return cache.campaignThemes?.objectives || [];
}

function getTemplateNamingRule() {
  return cache.templateNaming || {};
}

function getAllowedActions() {
  return cache.templateNaming?.allowedActions || {};
}

function getPersonasLibrary() {
  return cache.personasLibrary?.personas || [];
}

// 발송 메시지 브랜드 가이드라인 — 리전(법인)별 1건. 없으면 global 폴백.
function getBrandGuideline(regionId) {
  const list = cache.brandGuidelines?.guidelines || [];
  if (!list.length) return null;
  const rid = String(regionId || "").trim().toUpperCase();
  const byRegion = rid ? list.find((g) => String(g.region || "").toUpperCase() === rid) : null;
  return byRegion || list.find((g) => String(g.region || "").toLowerCase() === "global") || null;
}

function getBrandGuidelines() {
  return cache.brandGuidelines?.guidelines || [];
}

// 생성된 마케터 페르소나를 라이브러리(personas-library.json)에 자동 저장
//   - 사람 이름(displayName/personaName) 기준 중복이면 skip (멱등)
//   - 추후 캠페인에서 /persona 로 재사용 가능
//   - 반환: { saved: [신규 저장된 ids], skipped: [이미 있던 names] }
function savePersonasToLibrary(personas, meta = {}) {
  if (!Array.isArray(personas) || personas.length === 0) return { saved: [], skipped: [] };
  const filename = POLICY_FILES.personasLibrary;
  const fullPath = path.join(POLICY_DIR, filename);

  let doc = cache.personasLibrary;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.personas)) {
    doc = { version: "1.2", personaType: "marketer", personas: [] };
  }
  const existingNames = new Set(
    doc.personas.map((p) => normKey(p.displayName || p.personaName || p.name))
  );

  const saved = [];
  const skipped = [];
  const nowIso = new Date().toISOString();

  for (const p of personas) {
    const human = String(p.displayName || p.personaName || p.name || "").trim();
    if (!human) continue;
    const key = normKey(human);
    if (existingNames.has(key)) { skipped.push(human); continue; }
    existingNames.add(key);

    const slug = key.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "persona";
    const id = `saved_${slug}_${Date.now().toString(36)}_${saved.length}`;
    doc.personas.push({
      id,
      displayName: human,
      personaName: human,
      name: human,
      label: String(p.label || "").trim(),
      shortSummary: String(p.shortSummary || "").trim(),
      ageRange: String(p.ageRange || "").trim(),
      lifeStage: String(p.lifeStage || "").trim(),
      motivation: String(p.motivation || "").trim(),
      barrier: String(p.barrier || "").trim(),
      preferredValue: String(p.preferredValue || "").trim(),
      messageAngle: String(p.messageAngle || "").trim(),
      recommendedCta: String(p.recommendedCta || "").trim(),
      region: meta.region || null,
      product: meta.product || null,
      channel: meta.channel || null,
      source: "auto_generated",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    saved.push(id);
  }

  if (saved.length > 0) {
    doc.updatedAt = nowIso;
    try {
      fs.writeFileSync(fullPath, JSON.stringify(doc, null, 2), "utf-8");
      cache.personasLibrary = doc;
    } catch (e) {
      console.error("[policy-loader] savePersonasToLibrary write failed:", e && e.message);
      return { saved: [], skipped, error: e && e.message };
    }
  }
  return { saved, skipped };
}

function normKey(s) {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// v1.4: 브랜드홈 이미지/슬로건
function getBrandAssets() {
  return cache.brandAssets?.assets || [];
}

function getBrandSlogans() {
  return cache.brandAssets?.slogans || [];
}

function getSloganById(id) {
  return getBrandSlogans().find((s) => s.id === id) || null;
}

// 브랜드홈 검색: query(키워드) + 선택적 product/season/channel 필터링, 점수순 정렬
function searchBrandAssets({ query = "", product = "", season = "", channel = "", limit = 12 } = {}) {
  const q = String(query || "").toLowerCase().trim();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const assets = getBrandAssets();

  const scored = assets.map((a) => {
    let score = 0;
    const hay = [
      a.title, a.titleEn, a.product, a.season,
      ...(a.tags || []),
      ...(a.channel || []),
      ...((a.slogans || []).map((sid) => {
        const s = getSloganById(sid);
        return s ? `${s.text} ${s.textKo}` : "";
      })),
    ].join(" ").toLowerCase();

    // 키워드 매칭 — 짧은 영문 토큰(<=3)은 단어 경계 매칭(ev가 every/drive에 오매칭 방지)
    terms.forEach((t) => {
      const isShortEn = /^[a-z]+$/.test(t) && t.length <= 3;
      let matched;
      if (isShortEn) {
        const re = new RegExp(`(^|[^a-z])${t}([^a-z]|$)`, "i");
        matched = re.test(hay);
      } else {
        matched = hay.includes(t);
      }
      if (matched) score += 2;
    });
    // 필터 가중치
    if (product && String(a.product).toLowerCase() === String(product).toLowerCase()) score += 3;
    if (season && (String(a.season).toLowerCase() === String(season).toLowerCase() || a.season === "all")) score += 1;
    if (channel && (a.channel || []).map((c) => c.toLowerCase()).includes(String(channel).toLowerCase())) score += 1;

    return { asset: a, score };
  });

  // 검색어가 없으면 전체 반환(최신순 가정), 있으면 점수>0만
  let out = terms.length || product || season || channel
    ? scored.filter((s) => s.score > 0)
    : scored;

  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit).map((s) => {
    const a = s.asset;
    return {
      ...a,
      matchedSlogans: (a.slogans || []).map((sid) => getSloganById(sid)).filter(Boolean),
    };
  });
}

// v1.4: 브랜드홈 검색 전 추천 태그/키워드 칩 (기획서: 태그 제안 → 클릭/직접입력)
// context(product/season)를 반영해 우선순위 조정
function getBrandSuggestChips({ product = "", season = "", limit = 10, lang = "ko" } = {}) {
  const assets = getBrandAssets();
  const products = getProducts();
  const isKo = lang !== "en";

  // 언어별 태그 빈도 집계 (한국어면 한글 태그, 영어면 영문 태그)
  const tagFreq = {};
  assets.forEach((a) => {
    (a.tags || []).forEach((t) => {
      const isKoTag = /[가-훣]/.test(t);
      if (isKo ? isKoTag : !isKoTag) tagFreq[t] = (tagFreq[t] || 0) + 1;
    });
  });

  const chips = [];
  const pushed = new Set();
  const add = (label, query, kind) => {
    const key = label.toLowerCase();
    if (pushed.has(key)) return;
    pushed.add(key);
    chips.push({ label, query: query || label, kind });
  };

  // 1) 컨텍스트 차종 먼저
  if (product) {
    const prod = products.find(
      (p) => p.id === product || (p.name && p.name.toLowerCase() === String(product).toLowerCase())
    );
    const label = prod ? (isKo ? (prod.displayName?.ko || prod.name) : (prod.name || prod.displayName?.en)) : "";
    // generic term 또는 빈 값은 칩으로 추가하지 않음
    if (label) {
      const q = prod?.name || label; // 검색어는 제품명
      add(String(label), String(q), "product");
    }
  }

  // 2) 컨텍스트 시즌
  const seasonLabels = isKo
    ? { spring: "봄", summer: "여름", autumn: "가을", winter: "겨울" }
    : { spring: "spring", summer: "summer", autumn: "autumn", winter: "winter" };
  if (season && seasonLabels[season]) add(seasonLabels[season], seasonLabels[season], "season");

  // 3) 인기 테마 태그 (빈도순)
  Object.entries(tagFreq)
    .sort((a, b) => b[1] - a[1])
    .forEach(([tag]) => add(tag, tag, "tag"));

  // 4) 시즌 전체(컨텍스트 없을 때 보완)
  Object.values(seasonLabels).forEach((s) => add(s, s, "season"));

  return chips.slice(0, limit);
}

function getMetadata() {
  return {
    loadedAt,
    policyDir: POLICY_DIR,
    files: POLICY_FILES,
    versions: Object.fromEntries(
      Object.entries(cache).map(([k, v]) => [k, v?.version || null])
    ),
  };
}

async function reload() {
  loadAll();
  return getMetadata();
}

/* -------------------- Bootstrap -------------------- */
loadAll();

module.exports = {
  getChannels,
  getChannel,
  getProducts,
  getGenericProductTerms,
  getProductAliases,
  getRegions,
  getRegionConfidenceRules,
  getMarketingContext,
  getSeasons,
  getSeasonByMonth,
  getPersonaNamePool,
  getIntentKeywords,
  getAllIntents,
  getOrdinalPatterns,
  getPersonaHeuristics,
  getCampaignThemes,
  getCampaignTheme,
  getObjectives,
  getTemplateNamingRule,
  getAllowedActions,
  getPersonasLibrary,
  savePersonasToLibrary,
  getBrandGuideline,
  getBrandGuidelines,
  getBrandAssets,
  getBrandSlogans,
  getSloganById,
  searchBrandAssets,
  getBrandSuggestChips,
  getMetadata,
  reload,
};
