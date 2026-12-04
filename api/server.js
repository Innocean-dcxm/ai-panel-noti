const express = require("express");
const crypto = require("crypto");
const {
  BedrockRuntimeClient,
  InvokeModelCommand,
} = require("@aws-sdk/client-bedrock-runtime");

const {
  mcpHealthCheck,
  listMcpTools,
  generateImageViaMcp,
} = require("./lib/mcp-client");

const {
  getRedisClient,
  getSession,
  setSession,
  buildSessionPayload,
  SESSION_TTL_SECONDS,
} = require("./lib/session-store");

const policyLoader = require("./lib/policy-loader");
const settingsRouter = require("./routes/settings");
const {
  detectSettingsIntent,
  buildExtractionPrompt,
} = require("./lib/settings-intent");

const app = express();
const port = process.env.PORT || 3301;

const REGION = process.env.AWS_REGION || "ap-northeast-2";
const MODEL_ID =
  process.env.BEDROCK_MODEL_ID ||
  "global.anthropic.claude-sonnet-4-6"; // 2026-12-04: 3.5 Sonnet (20240620) end of life

const bedrock = new BedrockRuntimeClient({
  region: REGION,
});

app.use(express.json({ limit: "2mb" }));

// v1.3: Settings CRUD API (channels/products/regions/... policies)
app.use("/api/settings", settingsRouter);

/* ------------------------------------------------------------------ */
/* HELPERS                                                             */
/* ------------------------------------------------------------------ */

function normalizeText(value) {
  return String(value || "").toLowerCase().trim();
}

function hasAny(text, keywords) {
  return keywords.some((keyword) => text.includes(keyword));
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^\w가-힣]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function getLanguageFromContext(context, userInput) {
  const ctxLang = String(context?.language || "").toLowerCase();
  if (ctxLang.startsWith("ko")) return "ko";
  if (ctxLang.startsWith("en")) return "en";
  if (ctxLang.startsWith("ja")) return "ja";
  return /[가-힣]/.test(String(userInput || "")) ? "ko" : "en";
}

function ensureSessionId(sessionId) {
  if (sessionId && String(sessionId).trim()) return String(sessionId).trim();
  return crypto.randomUUID();
}

// v1.4: image_generation → brand_search 로 전환
function detectBrandSearchIntent(userInput) {
  const text = normalizeText(userInput);
  return hasAny(text, policyLoader.getIntentKeywords("brand_search"));
}

function detectImageIntent(userInput) {
  const text = normalizeText(userInput);
  return hasAny(text, policyLoader.getIntentKeywords("image_generation"));
}

function detectPersonaIntent(userInput) {
  const text = normalizeText(userInput);
  return hasAny(text, policyLoader.getIntentKeywords("persona_generation"));
}

function detectPersonaBasedCopyIntent(userInput, context) {
  const text = normalizeText(userInput);
  const hasSelectedPersona = !!context?.selectedPersona;
  // v1.4 fix: selectedPersona만으로 무조건 트리거하면 이후 모든 입력이
  // persona_based_copy로 오인식됨(설정 조회 등 차단). 명시적 카피 작성
  // 의도 키워드가 있을 때만 발동. selectedPersona는 보조 신호로만 사용.
  const hasCopyKeyword = hasAny(
    text,
    policyLoader.getIntentKeywords("persona_based_copy")
  );
  return hasCopyKeyword && hasSelectedPersona
    ? true
    : hasCopyKeyword;
}

function detectCampaignRecommendationIntent(userInput) {
  const text = normalizeText(userInput);
  return hasAny(text, policyLoader.getIntentKeywords("campaign_recommendation"));
}

// v1.4: 슬래시 스킬 커맨드 — /product, /channel, /region, /season, /theme, /persona
// 기획안 상 컴맨드로 설정 CRUD 진입. 예:
//   "/product"            -> products 조회(read)
//   "/product add 그랜저" -> products 추가(create)
//   "/product delete 코나" -> products 삭제(delete)
const SLASH_COMMAND_MAP = {
  product: "products",
  products: "products",
  channel: "channels",
  channels: "channels",
  region: "regions",
  regions: "regions",
  season: "seasons",
  seasons: "seasons",
  theme: "themes",
  themes: "themes",
  persona: "personas",
  personas: "personas",
};
const SLASH_OP_MAP = {
  add: "create", create: "create", 추가: "create", 등록: "create", 생성: "create",
  update: "update", edit: "update", 수정: "update", 변경: "update",
  delete: "delete", remove: "delete", del: "delete", 삭제: "delete", 제거: "delete",
  list: "read", read: "read", 조회: "read", 목록: "read",
};

function parseSlashCommand(userInput) {
  const raw = String(userInput || "").trim();
  if (!raw.startsWith("/")) return null;

  // /command [op] [rest...]
  const withoutSlash = raw.slice(1);
  const tokens = withoutSlash.split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;

  const cmd = tokens[0].toLowerCase();
  const category = SLASH_COMMAND_MAP[cmd];
  if (!category) return null; // 알 수 없는 커맨드

  let operation = "read";
  let argStart = 1;
  if (tokens[1] && SLASH_OP_MAP[tokens[1].toLowerCase()]) {
    operation = SLASH_OP_MAP[tokens[1].toLowerCase()];
    argStart = 2;
  }

  const args = tokens.slice(argStart).join(" ").trim();

  return {
    isSlash: true,
    command: cmd,
    category,
    operation,
    args,
    // 추출 프롬프트에 전달할 자연어 재구성
    naturalized:
      operation === "read"
        ? `${category} 목록 보여줘`
        : `${args} ${category} ${operation}`,
  };
}

function buildChannelContext(context) {
  const channelId = String(context?.channel || "whatsapp").toLowerCase();
  const found =
    policyLoader.getChannel(channelId) ||
    policyLoader.getChannel("whatsapp") ||
    (policyLoader.getChannels()[0] || null);

  if (!found) {
    return {
      channel: channelId,
      name: channelId,
      tone: "clear, concise",
      recommendedFields: ["templateName", "header", "body", "buttonText"],
      templatePrefix: channelId.slice(0, 3),
    };
  }

  return {
    channel: found.id,
    name: found.name,
    tone: found.tone,
    recommendedFields: found.recommendedFields || ["templateName", "body"],
    templatePrefix: found.templatePrefix || found.id.slice(0, 3),
  };
}

function localizeSeason(season, lang = "ko") {
  if (lang !== "ko") return season;

  const map = {
    spring: "봄",
    summer: "여름",
    autumn: "가을",
    winter: "겨울",
  };

  return map[season] || season;
}

// v1.4: 사용자 입력에서 시즌 명시 감지 (서버 날짜보다 우선)
function detectSeasonFromInput(userInput) {
  const t = normalizeText(userInput);
  if (!t) return null;
  const map = [
    { id: "spring", kw: ["spring", "봄"] },
    { id: "summer", kw: ["summer", "여름"] },
    { id: "autumn", kw: ["autumn", "fall", "가을"] },
    { id: "winter", kw: ["winter", "겨울"] },
  ];
  for (const s of map) {
    if (s.kw.some((k) => t.includes(k))) return s.id;
  }
  return null;
}

function buildTemporalContext(userInput = "") {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();

  const seasonEntry = policyLoader.getSeasonByMonth(month);
  const detectedSeason = detectSeasonFromInput(userInput);
  const season = detectedSeason || seasonEntry?.id || "spring";

  const quarter =
    month <= 3 ? "Q1" :
    month <= 6 ? "Q2" :
    month <= 9 ? "Q3" : "Q4";

  return {
    nowIso: now.toISOString(),
    year,
    month,
    quarter,
    season,
    source: detectedSeason ? "user_input" : "server_date",
    confidence: "high",
  };
}

function buildRegionContext(context = {}) {
  const country = String(context?.country || context?.market || "").toUpperCase();
  const language = String(context?.language || "").toLowerCase();
  const timezone = String(context?.timezone || "").toLowerCase();

  const regions = policyLoader.getRegions();
  const confRules = policyLoader.getRegionConfidenceRules();

  let inferredRegion = "global";
  let confidence = confRules.none || "low";
  let source = "unknown";

  if (country) {
    source = "context.country";
    confidence = confRules.country || "high";
    const byCountry = regions.find((r) => (r.countries || []).includes(country));
    inferredRegion = byCountry ? byCountry.id : country;
  } else if (timezone) {
    source = "context.timezone";
    confidence = confRules.timezone || "medium";
    const byTz = regions.find((r) =>
      (r.timezones || []).some((tz) => timezone.includes(tz.toLowerCase()))
    );
    if (byTz) inferredRegion = byTz.id;
  } else if (language) {
    source = "context.language";
    confidence = confRules.language || "medium";
    const byLang = regions.find((r) =>
      (r.languages || []).some((lg) => language.startsWith(lg.toLowerCase()))
    );
    if (byLang) inferredRegion = byLang.id;
  }

  return {
    country: country || null,
    language: language || null,
    timezone: timezone || null,
    inferredRegion,
    confidence,
    source,
  };
}

function extractProductInfo(context = {}, userInput = "") {
  const text = normalizeText(userInput);

  const aliases = policyLoader.getProductAliases();
  const matchedEntry = aliases.find((entry) => text.includes(entry.alias));
  const matched = matchedEntry ? matchedEntry.name : null;

  return {
    product:
      context?.product ||
      context?.vehicle ||
      context?.model ||
      matched ||
      null,
    source:
      context?.product || context?.vehicle || context?.model
        ? "context"
        : matched
        ? "user_input"
        : "missing",
  };
}

function detectMissingCampaignInfo(context = {}, userInput = "") {
  const productInfo = extractProductInfo(context, userInput);

  return {
    needsProduct: !productInfo.product,
    productInfo,
  };
}

function needsContextConfirmation(regionContext, temporalContext, productCheck) {
  return (
    regionContext.confidence !== "high" ||
    !temporalContext.season ||
    productCheck.needsProduct
  );
}

function suggestCampaignTheme({
  channelContext,
  temporalContext,
  regionContext,
  productInfo,
}) {
  const channel = (channelContext && channelContext.channel) || "whatsapp";
  const season = (temporalContext && temporalContext.season) || "spring";
  const region = (regionContext && regionContext.inferredRegion) || "global";
  const product = (productInfo && productInfo.product) || "vehicle";

  const themeEntry = policyLoader.getCampaignTheme(channel, season);
  const channelObj = policyLoader.getChannel(channel);

  const recommendedThemeEn = themeEntry
    ? (themeEntry.themeEn || "").replace(/\{product\}/g, product)
    : (product + " " + season + " campaign");
  const recommendedThemeKo = themeEntry
    ? (themeEntry.themeKo || "").replace(/\{product\}/g, product)
    : (product + " " + season + " 캠페인");

  return {
    region,
    season,
    channel,
    product,
    recommendedObjective:
      (themeEntry && themeEntry.objective) ||
      (channelObj && channelObj.defaultObjective) ||
      "awareness",
    recommendedTheme: recommendedThemeEn,
    displayTheme: recommendedThemeKo,
    recommendedPersonaHint:
      (themeEntry && themeEntry.personaHint) || "broad lifestyle-fit audience",
  };
}

/* ------------------------------------------------------------------ */
/* PERSONA LOCAL NAME POOLS                                            */
/* ------------------------------------------------------------------ */

// PERSONA_NAME_POOLS moved to policies/persona-name-pools.json

function getLocalizedPersonaNamePool(regionContext, lang) {
  // 채팅 언어(lang)를 최우선한다. 영어 시연이면 리전이 KR이어도 영어 이름이 나와야 한다.
  //   ko → 한글 이름, ja → 일본 이름, 그 외(en 포함) → 영어 이름.
  if (lang === "ko") return policyLoader.getPersonaNamePool("KR");
  if (lang === "ja") return policyLoader.getPersonaNamePool("JP");
  // 영어 채팅: 리전이 영어권(US/EU/EN)면 해당 풀, 아니면 EN 기본
  const regionId = regionContext && regionContext.inferredRegion;
  if (regionId && ["US", "EU", "EN", "global"].includes(regionId)) {
    const pool = policyLoader.getPersonaNamePool(regionId);
    if (pool && pool.length) return pool;
  }
  return policyLoader.getPersonaNamePool("EN");
}

function assignDisplayNamesToPersonas(personas, regionContext, lang) {
  const pool = [...getLocalizedPersonaNamePool(regionContext, lang)];
  const used = new Set();

  return personas.map((persona, index) => {
    let displayName = String(persona.displayName || persona.name || "").trim();

    if (!displayName) {
      let candidate = pool[index] || pool[0] || `Persona ${index + 1}`;
      let guard = 0;
      while (used.has(candidate) && guard < pool.length) {
        candidate = pool[(index + guard + 1) % pool.length];
        guard += 1;
      }
      displayName = candidate;
    }

    used.add(displayName);

    return {
      ...persona,
      id: persona.id || `persona_${index + 1}`,
      displayName,
      name: displayName,
      personaName: String(persona.personaName || displayName || "").trim(),
    };
  });
}

function normalizePersonas(personas, regionContext, lang) {
  if (!Array.isArray(personas)) return [];

  const cleaned = personas
    .map((p, index) => {
      if (!p || typeof p !== "object") return null;

      return {
        id:
          typeof p.id === "string" && p.id.trim()
            ? p.id.trim()
            : `persona_${index + 1}`,
        displayName: String(p.displayName || p.personaName || p.name || "").trim(),
        personaName: String(p.personaName || p.displayName || p.name || "").trim(),
        name: String(p.name || p.displayName || "").trim(),
        label: String(p.label || "").trim(),
        shortSummary: String(p.shortSummary || "").trim(),
        ageRange: String(p.ageRange || "").trim(),
        lifeStage: String(p.lifeStage || "").trim(),
        motivation: String(p.motivation || "").trim(),
        barrier: String(p.barrier || "").trim(),
        preferredValue: String(p.preferredValue || "").trim(),
        messageAngle: String(p.messageAngle || "").trim(),
        recommendedCta: String(p.recommendedCta || "").trim(),
      };
    })
    .filter(Boolean)
    .slice(0, 3);

  return assignDisplayNamesToPersonas(cleaned, regionContext, lang);
}

function normalizeSelectedPersona(selectedPersona) {
  if (!selectedPersona || typeof selectedPersona !== "object") return null;

  return {
    id: String(selectedPersona.id || "").trim(),
    displayName: String(selectedPersona.displayName || selectedPersona.personaName || selectedPersona.name || "").trim(),
    personaName: String(selectedPersona.personaName || selectedPersona.displayName || selectedPersona.name || "").trim(),
    name: String(selectedPersona.name || selectedPersona.displayName || "").trim(),
    label: String(selectedPersona.label || "").trim(),
    shortSummary: String(selectedPersona.shortSummary || "").trim(),
    ageRange: String(selectedPersona.ageRange || "").trim(),
    lifeStage: String(selectedPersona.lifeStage || "").trim(),
    motivation: String(selectedPersona.motivation || "").trim(),
    barrier: String(selectedPersona.barrier || "").trim(),
    preferredValue: String(selectedPersona.preferredValue || "").trim(),
    messageAngle: String(selectedPersona.messageAngle || "").trim(),
    recommendedCta: String(selectedPersona.recommendedCta || "").trim(),
  };
}

/* ------------------------------------------------------------------ */
/* SMART PERSONA MATCHER                                               */
/* ------------------------------------------------------------------ */

function extractOrdinalIndex(text) {
  const normalized = normalizeText(text);

  const rules = [
    { patterns: ["1번", "첫 번째", "첫째", "one", "first", "1st"], index: 0 },
    { patterns: ["2번", "두 번째", "둘째", "two", "second", "2nd"], index: 1 },
    { patterns: ["3번", "세 번째", "셋째", "three", "third", "3rd"], index: 2 },
  ];

  for (const rule of rules) {
    if (rule.patterns.some((p) => normalized.includes(normalizeText(p)))) {
      return rule.index;
    }
  }

  return null;
}

function buildPersonaSearchTerms(persona) {
  const terms = new Set();

  [
    persona.id,
    persona.displayName,
    persona.name,
    persona.label,
    persona.shortSummary,
    persona.lifeStage,
    persona.preferredValue,
    persona.messageAngle,
  ].forEach((value) => {
    const v = normalizeText(value);
    if (v) terms.add(v);
  });

  const heuristics = [
    ["가족", "패밀리", "family", "아빠", "엄마", "부모"],
    ["워킹맘", "working mom", "직장맘"],
    ["아웃도어", "outdoor", "캠핑", "등산", "골프"],
    ["프리미엄", "premium", "고급감", "임원"],
    ["실용", "practical", "효율", "다재다능"],
    ["안전", "safety"],
    ["도심", "urban", "출퇴근"],
  ];

  const personaBlob = normalizeText(
    [
      persona.label,
      persona.shortSummary,
      persona.lifeStage,
      persona.preferredValue,
      persona.messageAngle,
    ].join(" ")
  );

  heuristics.forEach((group) => {
    if (group.some((term) => personaBlob.includes(normalizeText(term)))) {
      group.forEach((term) => terms.add(normalizeText(term)));
    }
  });

  return Array.from(terms).filter(Boolean);
}

function findSelectedPersonaFromInput(userInput, personas = []) {
  const text = normalizeText(userInput);
  if (!Array.isArray(personas) || personas.length === 0) return null;

  const ordinalIndex = extractOrdinalIndex(text);
  if (ordinalIndex !== null && personas[ordinalIndex]) {
    return normalizeSelectedPersona(personas[ordinalIndex]);
  }

  let bestMatch = null;
  let bestScore = 0;

  for (const persona of personas) {
    const searchTerms = buildPersonaSearchTerms(persona);
    let score = 0;

    searchTerms.forEach((term) => {
      if (term && text.includes(term)) {
        if (
          term === normalizeText(persona.displayName) ||
          term === normalizeText(persona.name)
        ) {
          score += 5;
        } else if (term === normalizeText(persona.label)) {
          score += 4;
        } else {
          score += 1;
        }
      }
    });

    if (score > bestScore) {
      bestScore = score;
      bestMatch = persona;
    }
  }

  return bestScore > 0 ? normalizeSelectedPersona(bestMatch) : null;
}

/* ------------------------------------------------------------------ */
/* BEDROCK                                                             */
/* ------------------------------------------------------------------ */

async function callBedrock(prompt, options = {}) {
  // LLM kill switch (2026-10-22): if this flag file exists, never call Bedrock (no token cost).
  // Re-enable: sudo rm /home/ec2-user/inno-axon/ai-panel-noti/api/LLM_DISABLED  (no restart needed)
  if (require("fs").existsSync(__dirname + "/LLM_DISABLED")) {
    throw new Error("LLM disabled (LLM_DISABLED flag)");
  }
  const payload = {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: options.maxTokens || 1600,
    temperature: 0.4,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: prompt }],
      },
    ],
  };

  const command = new InvokeModelCommand({
    modelId: MODEL_ID,
    contentType: "application/json",
    accept: "application/json",
    body: JSON.stringify(payload),
  });

  const response = await bedrock.send(command);
  const raw = Buffer.from(response.body).toString("utf-8");
  const parsed = JSON.parse(raw);

  return parsed?.content?.[0]?.text || "{}";
}

// v1.4: LLM JSON 문자열 내 이스케이프 안된 제어문자(줄바꿈 등) 복구
// 문자열 리터럴 내부의 생명문자(\n, \r, \t)를 이스케이프해 JSON.parse 가능하게 함
function sanitizeJsonControlChars(raw) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === "\n") { out += "\\n"; continue; }
      if (ch === "\r") { out += "\\r"; continue; }
      if (ch === "\t") { out += "\\t"; continue; }
    }
    out += ch;
  }
  return out;
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    const match = String(text || "").match(/\{[\s\S]*\}/);
    if (!match) return null;

    try {
      return JSON.parse(match[0]);
    } catch (err2) {
      // v1.4: 제어문자 산이티지 후 재시도
      try {
        return JSON.parse(sanitizeJsonControlChars(match[0]));
      } catch (err3) {
        return null;
      }
    }
  }
}

function normalizeActions(actions) {
  if (!Array.isArray(actions)) return [];

  const allowed = policyLoader.getAllowedActions();
  const allowedTypes = new Set(allowed.types || [
    "fill_form", "patch_field", "set_category", "set_message_type", "clear_field",
  ]);
  const allowedFields = new Set(allowed.fields || [
    "templateName", "header", "body", "buttonText",
    "businessProfile", "senderNumber", "language", "brief",
  ]);
  const allowedCategories = allowed.categories || ["marketing", "utility", "auth"];
  const allowedMessageTypes = allowed.messageTypes || ["text", "richMedia", "carousel", "auth"];

  return actions
    .filter((action) => action && allowedTypes.has(action.type))
    .map((action) => {
      if (action.type === "fill_form") {
        const fields = {};
        const src = action.fields || {};
        Object.keys(src).forEach((key) => {
          if (allowedFields.has(key) && typeof src[key] === "string") {
            fields[key] = src[key];
          }
        });
        return { type: "fill_form", fields };
      }

      if (action.type === "patch_field") {
        const field = action.field;
        const value = action.value;
        if (allowedFields.has(field) && typeof value === "string") {
          return { type: "patch_field", field, value };
        }
        return null;
      }

      if (action.type === "set_category") {
        const value = action.value;
        if (allowedCategories.includes(value)) {
          return { type: "set_category", value };
        }
        return null;
      }

      if (action.type === "set_message_type") {
        const value = action.value;
        if (allowedMessageTypes.includes(value)) {
          return { type: "set_message_type", value };
        }
        return null;
      }

      if (action.type === "clear_field") {
        const field = action.field;
        if (allowedFields.has(field)) {
          return { type: "clear_field", field };
        }
        return null;
      }

      return null;
    })
    .filter(Boolean);
}

function buildStandardResponse({
  sessionId,
  assistantMessage = "",
  responseLanguage = "ko",
  actions = [],
  followUp = "",
  personas = [],
  selectedPersona = null,
  image = null,
  inferredContext = null,
  needsConfirmation = false,
  missingFields = [],
  campaignSuggestion = null,
  cards = [],
  brandAssets = [],
  brandChips = [],
}) {
  return {
    sessionId,
    assistantMessage,
    responseLanguage,
    actions,
    followUp,
    personas,
    selectedPersona,
    image,
    inferredContext,
    needsConfirmation,
    missingFields,
    campaignSuggestion,
    cards,
    brandAssets,
    brandChips,
  };
}

// v1.4: 마케팅 플로우 제안 카드 빌더
// 대화뿐 아니라 클릭 가능한 카드 섹션으로 다음 액션을 제안
function buildFlowCards({ stage, lang, product }) {
  const ko = lang === "ko";
  const p = product || (ko ? "해당 차종" : "the vehicle");
  // stage: "campaign" | "persona" | "copy"
  if (stage === "campaign") {
    return [
      {
        id: "reco_theme",
        icon: "🎯",
        title: ko ? "추천 캠페인 테마" : "Recommended campaign theme",
        desc: ko ? "시즌·채널 기반 바로 추천" : "Season & channel based",
        prompt: ko ? "지금 시즌에 맞는 캠페인 추천해줘" : "Recommend a seasonal campaign",
      },
      {
        id: "brand_search",
        icon: "🖼️",
        title: ko ? "브랜드홈 이미지 검색" : "Search brand images",
        desc: ko ? "저장된 현대차 비주얼" : "Saved Hyundai visuals",
        prompt: ko ? "브랜드홈 이미지 찾아줘" : "Search brand images",
      },
      {
        id: "gen_personas",
        icon: "👥",
        title: ko ? "AI Copywriter 톤 3개 생성 (선택)" : "Generate 3 AI Copywriter tones (optional)",
        desc: ko ? `${p} 캠페인 톤을 정할 AI Copywriter` : `AI Copywriter voices for ${p}`,
        prompt: ko ? `${p} 캠페인 메시지 톤을 정할 AI Copywriter 3개 만들어줘` : `Generate 3 AI Copywriter tones to define the message tone for ${p}`,
      },
    ];
  }
  if (stage === "persona") {
    return [
      {
        id: "write_copy",
        icon: "✍️",
        title: ko ? "이 AI Copywriter 톤으로 문구 작성" : "Write copy in this AI Copywriter's voice",
        desc: ko ? "선택 AI Copywriter 톤·문체 맞춤 카피" : "Copy in the selected AI Copywriter's tone",
        prompt: ko ? "1번 AI Copywriter 톤으로 메시지 문구 작성해서 좌측에 반영해줘" : "Write a message in AI Copywriter 1's voice and apply to the left form",
      },
      {
        id: "brand_search",
        icon: "🖼️",
        title: ko ? "브랜드홈 이미지 검색" : "Search brand images",
        desc: ko ? "저장된 현대차 비주얼" : "Saved Hyundai visuals",
        prompt: ko ? "브랜드홈 이미지 찾아줘" : "Search brand images",
      },
    ];
  }
  return [];
}

// v1.5: 전체 시나리오를 카드형으로 — 어떤 응답이든 다음 액션을 클릭 카드로 제공
// stage: campaign | copy | brand | general
function buildNextStepCards({ stage, lang, hasSelectedPersona, hasDraft, product }) {
  const ko = lang === "ko";
  const p = product || (ko ? "\ud574\ub2f9 \ucc28\uc885" : "the vehicle");
  const C = {
    theme: {
      id: "reco_theme", icon: "\ud83c\udfaf",
      title: ko ? "\ucd94\ucc9c \uce90\ud398\uc778 \ud14c\ub9c8" : "Recommended campaign theme",
      desc: ko ? "\uc2dc\uc98c\u00b7\ucc44\ub110 \uae30\ubc18" : "Season & channel based",
      prompt: ko ? "\uc9c0\uae08 \uc2dc\uc98c\uc5d0 \ub9de\ub294 \uce90\ud398\uc778 \ucd94\ucc9c\ud574\uc918" : "Recommend a seasonal campaign",
    },
    writeCopy: {
      id: "write_copy", icon: "\u270d\ufe0f",
      title: ko ? "\uba54\uc2dc\uc9c0 \ubb38\uad6c \uc791\uc131" : "Write the message copy",
      desc: ko ? "\uc88c\uce21 \ud3fc\uc5d0 \ubc14\ub85c \ubc18\uc601" : "Apply to the left form",
      prompt: ko ? `${p} \uce90\ud398\uc778 \uba54\uc2dc\uc9c0 \ubb38\uad6c \uc791\uc131\ud574\uc11c \uc88c\uce21\uc5d0 \ubc18\uc601\ud574\uc918` : `Write the ${p} campaign message and apply to the left form`,
    },
    refine: {
      id: "refine_copy", icon: "\u2728",
      title: ko ? "\uc791\uc131 \uc911\uc778 \ubb38\uad6c \ub2e4\ub4ec\uae30" : "Refine current copy",
      desc: ko ? "\uc88c\uce21 \ub4dc\ub798\ud504\ud2b8 \uac1c\uc120" : "Improve the left draft",
      prompt: ko ? "\uc88c\uce21\uc5d0 \uc791\uc131 \uc911\uc778 \uba54\uc2dc\uc9c0\ub97c \ub354 \uc790\uc5f0\uc2a4\ub7fd\uac8c \ub2e4\ub4ec\uc5b4\uc11c \ubc18\uc601\ud574\uc918" : "Refine the message on the left and apply it",
    },
    tone: {
      id: "gen_personas", icon: "\ud83d\udc65",
      title: ko ? (hasSelectedPersona ? "\ub2e4\ub978 AI Copywriter \ud1a4\uc73c\ub85c" : "AI Copywriter \ud1a4 3\uac1c \uc0dd\uc131 (\uc120\ud0dd)") : (hasSelectedPersona ? "Switch AI Copywriter tone" : "Generate 3 AI Copywriter tones (optional)"),
      desc: ko ? "\ubb38\uccb4\ub97c \ubc14\uafd4 \uc7ac\uc791\uc131" : "Rewrite in another voice",
      prompt: ko ? "\uce90\ud398\uc778 \uba54\uc2dc\uc9c0 \ud1a4\uc744 \uc815\ud560 AI Copywriter 3\uac1c \ub9cc\ub4e4\uc5b4\uc918" : "Generate 3 AI Copywriter tones for the campaign",
    },
    brand: {
      id: "brand_search", icon: "\ud83d\uddbc\ufe0f",
      title: ko ? "\ube0c\ub79c\ub4dc\ud648 \uc774\ubbf8\uc9c0 \ucd94\uac00" : "Add brand image",
      desc: ko ? "\uc800\uc7a5\ub41c \ud604\ub300\ucc28 \ube44\uc8fc\uc5bc" : "Saved Hyundai visuals",
      prompt: ko ? "\ube0c\ub79c\ub4dc\ud648 \uc774\ubbf8\uc9c0 \ucc3e\uc544\uc918" : "Search brand images",
    },
  };
  if (stage === "copy") return [C.refine, C.tone, C.brand];
  if (stage === "brand") return [hasDraft ? C.refine : C.writeCopy, C.tone];
  if (stage === "campaign") return [C.writeCopy, C.brand, C.tone];
  // general: 상황에 맞춰 기본 카드
  if (hasDraft) return [C.refine, C.tone, C.brand];
  return [C.theme, C.writeCopy, C.brand];
}

/* ------------------------------------------------------------------ */
/* TEMPLATE NAME HELPER                                                */
/* ------------------------------------------------------------------ */

function buildTemplateName({
  regionContext,
  channelContext,
  product,
  temporalContext,
  objective,
  persona,
}) {
  const region = slugify(regionContext?.inferredRegion || "global");
  const channel = slugify(channelContext?.templatePrefix || channelContext?.channel || "wa");
  const productSlug = slugify(product || "vehicle");
  const season = slugify(temporalContext?.season || "season");
  const objectiveSlug = slugify(objective || "campaign");
  const personaSlug = slugify(persona?.displayName || persona?.name || "audience");

  return [region, channel, productSlug, season, objectiveSlug, personaSlug]
    .filter(Boolean)
    .join("_")
    .slice(0, 80);
}

/* ------------------------------------------------------------------ */
/* PROMPTS                                                             */
/* ------------------------------------------------------------------ */

function buildPersonaGenerationPrompt({
  context,
  userInput,
  messages,
  channelContext,
  inferredContext,
  campaignSuggestion,
  regionContext,
  marketingContext,
  lang,
}) {
  const responseLanguage = getLanguageFromContext(context, userInput);
  const recentMessages = Array.isArray(messages)
    ? messages
        .slice(-8)
        .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.text || ""}`)
        .join("\n")
    : "";

  const localizedPool = getLocalizedPersonaNamePool(regionContext, lang);

  // v1.4(기획서 §3.1): 국가별 Marketing Context 블록
  const mc = marketingContext || {};
  const marketingContextBlock = mc.tone
    ? `
Country / Market Persona Context (${mc.displayName || mc.regionId || "global"}):
- Marketing tone: ${mc.tone}
- Privacy sensitivity: ${mc.privacy || "n/a"}
- Communication preference: ${mc.communication || "n/a"}
- Key interests: ${(mc.interests || []).join(", ") || "n/a"}
- Preferred channels: ${(mc.channelPreference || []).join(", ") || "n/a"}`
    : "";

  return `
You are an AI campaign assistant for Hyundai CRM.

Goal:
Generate 3 distinct MARKETER personas (copywriter voices) for the requested campaign.
Each persona is NOT a target customer. Each persona is a professional in-house marketer/CRM copywriter
who ACTUALLY WORKS AT A HYUNDAI ENTITY, and whose expertise DEFINES THE MESSAGE TONE AND WRITING STYLE.

Hyundai in-house marketer requirement (STRICT):
- Write each persona as a real Hyundai employee, e.g. "Hyundai Motor HQ CRM team", "Hyundai Motor America CRM",
  "Hyundai Motor Europe brand comms", "Hyundai Mobility Japan CRM", or "Hyundai digital marketing team".
- Reflect the region context: if region is KR use Hyundai HQ, US = Hyundai Motor America, EU = Hyundai Motor Europe, JP = Hyundai Mobility Japan.
- Give each a plausible team, seniority (years at Hyundai), and a specialty aligned with the campaign.
- Prefer voices Hyundai brand would favor: trustworthy, premium, 'Progress for Humanity' aligned; avoid hard-sell, discount-led, or gimmicky voices.
Preferred persona examples (adapt, do not copy verbatim):
  * "30s Automotive SNS/Performance Copywriter (Hyundai digital marketing)"
  * "40s EV Brand Storyteller (Hyundai IONIQ marketing)"
  * "30s Brand CRM Lead guarding brand tone (Hyundai HQ CRM)"
  * "40s Premium Brand Editor (Hyundai Motor Europe)"
The user picks one persona to decide HOW the message is written, not WHO the audience is.

Persona control hierarchy (STRICT):
Global Brand Identity (Hyundai: Progress for Humanity, trustworthy, premium) → Country Context → Marketer Persona (writing voice).
Each marketer persona's writing style must respect the country's marketing tone, privacy sensitivity, communication preference, and interests below.
${marketingContextBlock}

Context:
- Channel: ${channelContext.name}
- Channel tone: ${channelContext.tone}
- UI context: ${JSON.stringify(context || {}, null, 2)}
- Inferred context: ${JSON.stringify(inferredContext || {}, null, 2)}
- Campaign suggestion: ${JSON.stringify(campaignSuggestion || {}, null, 2)}
- Recent conversation:
${recentMessages || "No previous conversation"}
- Latest user input:
${userInput || ""}
- Response language: ${responseLanguage}

Persona naming rules (IMPORTANT):
- Give each marketer a REAL HUMAN NAME (personal name), like a real Hyundai employee.
- displayName = that human name. This is how the user will recognize and REUSE the persona later.
- NAME LANGUAGE MUST MATCH the response language (${responseLanguage}):
  * If response language is English (en): use ENGLISH full names (first + last), e.g. "Sarah Kim", "David Lee", "Emily Carter".
  * If Korean (ko): use Korean full names, e.g. "김지훈", "이서연".
  * If Japanese (ja): use Japanese names.
- Prefer this candidate name pool (already localized to the current language/region): ${JSON.stringify(localizedPool)}
- Do NOT mix languages: for an English demo, ALL three names must be English full names.
- The professional role/specialty goes into the label field (NOT displayName).
- Use a different human name for each persona. Vary them across runs; don't repeat the same fixed names every time.
- personaName = same human name as displayName.

Formatting rules for assistantMessage:
- Make it easy to scan.
- Start with one short intro sentence stating these are marketer/copywriter voices (not target customers).
- Then show 3 persona blocks.
- Each block should describe the marketer's specialty, writing tone, and signature style.
- Use line breaks between persona blocks.

Rules:
- Generate exactly 3 MARKETER personas (copywriter voices).
- Every persona must be an in-house Hyundai employee (state the Hyundai entity/team in the label).
- Use IDs: persona_1, persona_2, persona_3.
- Make them professionally realistic and distinct as writing voices.
- Reflect the product, channel, region, and season in how each Hyundai marketer would write.
- Vary specialty, seniority (years at Hyundai), writing tone, and stylistic strengths.
- Do NOT describe them as customers/buyers. No purchase motivation, no buyer barriers.
- actions must be [].
- selectedPersona must be null.
- image must be null.

Field meaning (IMPORTANT — reinterpret each field as a MARKETER/COPYWRITER attribute, keep field names unchanged):
- displayName: the marketer's REAL HUMAN NAME (e.g. "이지훈", "Sarah Kim") — used as the card title and for later reuse
- personaName: same human name as displayName
- name: same human name as displayName
- label: professional title incl. age band + Hyundai entity/team + specialty (e.g. "30s Hyundai HQ CRM · SNS Copywriter")
- shortSummary: one line describing the writing tone / voice this Hyundai marketer produces
- ageRange: the marketer's own age band (persona of the writer)
- lifeStage: the marketer's Hyundai team + seniority (e.g. "Hyundai Motor America CRM, 7 yrs")
- motivation: what this writer aims to achieve in the copy (e.g. "spark curiosity and shareability")
- barrier: expressions/styles this writer deliberately AVOIDS (e.g. "avoids clichés and hard-sell")
- preferredValue: brand value this writer emphasizes (e.g. "trust + premium warmth")
- messageAngle: the signature stylistic angle / hook this writer uses
- recommendedCta: the CTA style this writer prefers

Each persona must include:
id, displayName, personaName, name, label, shortSummary, ageRange, lifeStage, motivation, barrier, preferredValue, messageAngle, recommendedCta

Return ONLY valid JSON in this exact format:
{
  "assistantMessage": "string",
  "responseLanguage": "${responseLanguage}",
  "actions": [],
  "followUp": "string",
  "personas": [
    {
      "id": "persona_1",
      "displayName": "string",
      "personaName": "string",
      "name": "string",
      "label": "string",
      "shortSummary": "string",
      "ageRange": "string",
      "lifeStage": "string",
      "motivation": "string",
      "barrier": "string",
      "preferredValue": "string",
      "messageAngle": "string",
      "recommendedCta": "string"
    },
    {
      "id": "persona_2",
      "displayName": "string",
      "personaName": "string",
      "name": "string",
      "label": "string",
      "shortSummary": "string",
      "ageRange": "string",
      "lifeStage": "string",
      "motivation": "string",
      "barrier": "string",
      "preferredValue": "string",
      "messageAngle": "string",
      "recommendedCta": "string"
    },
    {
      "id": "persona_3",
      "displayName": "string",
      "personaName": "string",
      "name": "string",
      "label": "string",
      "shortSummary": "string",
      "ageRange": "string",
      "lifeStage": "string",
      "motivation": "string",
      "barrier": "string",
      "preferredValue": "string",
      "messageAngle": "string",
      "recommendedCta": "string"
    }
  ],
  "selectedPersona": null,
  "image": null
}
`.trim();
}

function buildMessageGenerationPrompt({
  context,
  userInput,
  messages,
  channelContext,
  selectedPersona,
  inferredContext,
  campaignSuggestion,
  brandGuideline,
}) {
  const responseLanguage = getLanguageFromContext(context, userInput);
  const recentMessages = Array.isArray(messages)
    ? messages
        .slice(-8)
        .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.text || ""}`)
        .join("\n")
    : "";

  // 발송 메시지 브랜드 가이드라인 (해당 리전/법인 설정) — 준수 필수
  const bg = brandGuideline || null;
  const brandGuidelineBlock = bg
    ? `
Brand Message Guideline (MUST COMPLY — set by the ${bg.label || bg.region} entity):
- Brand naming: ${bg.brandNaming || "n/a"}
- MUST include: ${(bg.mustInclude || []).join("; ") || "n/a"}
- Do: ${(bg.dos || []).join("; ") || "n/a"}
- Do NOT: ${(bg.donts || []).join("; ") || "n/a"}
- Banned words (never use): ${(bg.bannedWords || []).join(", ") || "none"}
- Notes: ${bg.notes || "n/a"}
The brand guideline is MANDATORY and overrides stylistic choices when in conflict.`
    : "";

  return `
You are an AI campaign assistant for Hyundai CRM.
${brandGuidelineBlock}

Goal:
Create a campaign message written IN THE VOICE of the selected MARKETER persona.
The selected persona is a copywriter/marketer whose specialty defines the TONE and WRITING STYLE.
It is NOT the target audience. Write the copy as if this marketer authored it.

Context:
- Channel: ${channelContext.name}
- Channel tone: ${channelContext.tone}
- UI context: ${JSON.stringify(context || {}, null, 2)}
- Inferred context: ${JSON.stringify(inferredContext || {}, null, 2)}
- Campaign suggestion: ${JSON.stringify(campaignSuggestion || {}, null, 2)}
- Recent conversation:
${recentMessages || "No previous conversation"}
- Latest user input:
${userInput || ""}
- Response language: ${responseLanguage}

Selected marketer persona (writing voice):
${JSON.stringify(selectedPersona || {}, null, 2)}

Rules:
- STRICTLY comply with the Brand Message Guideline above (naming, must-include, do/don't, banned words). This is mandatory.
- Write in this marketer's tone/style: apply their messageAngle, preferredValue, and motivation; avoid what their barrier lists.
- The persona shapes HOW the message reads (voice/tone), not who receives it.
- Reflect season/product/channel when useful.
- Keep the copy channel-appropriate.
- Make it commercially useful and concise.
- Default to neutral personalization such as {{first_name}} instead of real hard-coded names in the body.
- If the request implies applying to the left-side form, return actions.
- If actions are returned, use fill_form unless only one field is changing.
- Prefer short CTA labels.
- selectedPersona should be returned again.
- personas must be [].
- image must be null.

Recommended left-form fields:
${JSON.stringify(channelContext.recommendedFields)}

Return ONLY valid JSON in this exact format:
{
  "assistantMessage": "string",
  "responseLanguage": "${responseLanguage}",
  "actions": [
    {
      "type": "fill_form",
      "fields": {
        "templateName": "string",
        "header": "string",
        "body": "string",
        "buttonText": "string"
      }
    }
  ],
  "followUp": "string",
  "personas": [],
  "selectedPersona": {
    "id": "string",
    "displayName": "string",
    "personaName": "string",
    "name": "string",
    "label": "string",
    "shortSummary": "string",
    "ageRange": "string",
    "lifeStage": "string",
    "motivation": "string",
    "barrier": "string",
    "preferredValue": "string",
    "messageAngle": "string",
    "recommendedCta": "string"
  },
  "image": null
}
`.trim();
}

function buildGeneralPrompt({
  context,
  userInput,
  messages,
  channelContext,
  inferredContext,
  campaignSuggestion,
}) {
  const responseLanguage = getLanguageFromContext(context, userInput);
  const recentMessages = Array.isArray(messages)
    ? messages
        .slice(-8)
        .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.text || ""}`)
        .join("\n")
    : "";

  return `
You are an AI campaign assistant for Hyundai CRM.

Goal:
Help the user with campaign planning and messaging.

Context:
- Channel: ${channelContext.name}
- Channel tone: ${channelContext.tone}
- UI context: ${JSON.stringify(context || {}, null, 2)}
- Inferred context: ${JSON.stringify(inferredContext || {}, null, 2)}
- Campaign suggestion: ${JSON.stringify(campaignSuggestion || {}, null, 2)}
- Recent conversation:
${recentMessages || "No previous conversation"}
- Latest user input:
${userInput || ""}
- Response language: ${responseLanguage}

Rules:
- Keep the response practical and concise.
- If the user seems to need personas first, suggest generating personas.
- If the user clearly asks for direct message writing, provide message copy.
- Return actions only if form-application is clearly requested.
- personas should be [] unless explicitly generating personas.
- selectedPersona should be null unless clearly available in context.
- image should be null.

Return ONLY valid JSON in this exact format:
{
  "assistantMessage": "string",
  "responseLanguage": "${responseLanguage}",
  "actions": [],
  "followUp": "string",
  "personas": [],
  "selectedPersona": null,
  "image": null
}
`.trim();
}

/* ------------------------------------------------------------------ */
/* IMAGE                                                               */
/* ------------------------------------------------------------------ */

function buildImagePromptEn({ userInput, selectedPersona, channelContext, campaignSuggestion }) {
  const personaHint = selectedPersona
    ? `Marketer voice hint: ${selectedPersona.label || selectedPersona.displayName || selectedPersona.name}, writing intent: ${selectedPersona.motivation}, emphasized value: ${selectedPersona.preferredValue}, style angle: ${selectedPersona.messageAngle}.`
    : "";

  return [
    "A premium Hyundai campaign visual.",
    `Channel context: ${channelContext.name}.`,
    campaignSuggestion?.recommendedTheme
      ? `Campaign theme: ${campaignSuggestion.recommendedTheme}.`
      : "",
    personaHint,
    "Clean commercial composition with strong brand feel.",
    "Modern automotive campaign style, polished lighting, premium atmosphere.",
    "No text overlay, no watermark, no embedded logo.",
    `User request: ${userInput}`,
  ]
    .filter(Boolean)
    .join(" ");
}

function parseMcpImageResult(result) {
  const response = {
    raw: result || null,
    text: "",
    assetUrl: "",
    serverPath: "",
    meta: [],
  };

  const content =
    result?.content || result?.contents || result?.result?.content || [];

  if (Array.isArray(content)) {
    for (const item of content) {
      if (typeof item?.text === "string") {
        const line = item.text.trim();

        if (!response.text) response.text = line;
        response.meta.push(line);

        const urlMatch = line.match(/https?:\/\/[^\s]+/);
        if (urlMatch && !response.assetUrl) {
          response.assetUrl = urlMatch[0];
        }

        const serverPathMatch = line.match(/serverPath:\s*(.+)$/i);
        if (serverPathMatch && !response.serverPath) {
          response.serverPath = serverPathMatch[1].trim();
        }
      }

      if (typeof item?.url === "string" && !response.assetUrl) {
        response.assetUrl = item.url;
      }

      if (typeof item?.uri === "string" && !response.assetUrl) {
        response.assetUrl = item.uri;
      }
    }
  }

  if (!response.text && typeof result?.text === "string") {
    response.text = result.text;
  }

  if (!response.assetUrl && typeof result?.url === "string") {
    response.assetUrl = result.url;
  }

  return response;
}

/* ------------------------------------------------------------------ */
/* FALLBACK                                                            */
/* ------------------------------------------------------------------ */

function buildFallbackResponse({ sessionId, context, userInput }) {
  const lang = getLanguageFromContext(context, userInput);

  if (lang === "ko") {
    return buildStandardResponse({
      sessionId,
      assistantMessage:
        "추천 캠페인 테마부터 메시지 작성까지 도와드릴 수 있습니다. 현재 채널과 시즌을 참고해 캠페인 방향을 바로 제안해드리고, 필요하면 AI Copywriter 톤도 만들 수 있습니다.",
      responseLanguage: "ko",
      actions: [],
      followUp:
        "예: '지금 시즌에 맞는 WhatsApp 캠페인 추천해줘' (AI Copywriter 생성은 선택사항)",
      personas: [],
      selectedPersona: null,
      image: null,
      inferredContext: null,
      needsConfirmation: false,
      missingFields: [],
      campaignSuggestion: null,
    });
  }

  return buildStandardResponse({
    sessionId,
    assistantMessage:
      "I can recommend a campaign based on the current channel and season, then generate personas and messages.",
    responseLanguage: "en",
    actions: [],
    followUp:
      "For example: 'Recommend a seasonal WhatsApp campaign' or 'Generate 3 personas for a test-drive campaign.'",
    personas: [],
    selectedPersona: null,
    image: null,
    inferredContext: null,
    needsConfirmation: false,
    missingFields: [],
    campaignSuggestion: null,
  });
}

/* ------------------------------------------------------------------ */
/* SESSION MERGE                                                       */
/* ------------------------------------------------------------------ */

function mergeContextWithSession(context = {}, session = null) {
  if (!session) return context;

  return {
    ...context,
    channel: context?.channel || session?.context?.channel || null,
    language: context?.language || session?.context?.language || null,
    country: context?.country || session?.context?.country || null,
    timezone: context?.timezone || session?.context?.timezone || null,
    product: context?.product || session?.context?.product || null,
    personas: Array.isArray(context?.personas) && context.personas.length
      ? context.personas
      : session?.personas || [],
    selectedPersona: context?.selectedPersona || session?.selectedPersona || null,
  };
}

async function persistResponseToSession({
  sessionId,
  existingSession,
  context,
  userInput,
  response,
}) {
  const payload = buildSessionPayload({
    existingSession,
    sessionId,
    context,
    userInput,
    assistantMessage: response.assistantMessage,
    personas: response.personas,
    selectedPersona: response.selectedPersona,
    campaignSuggestion: response.campaignSuggestion,
    inferredContext: response.inferredContext,
    actions: response.actions,
  });

  await setSession(sessionId, payload);
}

/* ------------------------------------------------------------------ */
/* ROUTES                                                              */
/* ------------------------------------------------------------------ */

app.get("/health", async (req, res) => {
  let mcpStatus = { loaded: true, reachable: false };
  let redisStatus = { loaded: true, reachable: false };

  try {
    await mcpHealthCheck();
    mcpStatus.reachable = true;
  } catch (_) {}

  try {
    const client = await getRedisClient();
    await client.ping();
    redisStatus.reachable = true;
  } catch (_) {}

  res.json({
    ok: true,
    region: REGION,
    modelId: MODEL_ID,
    features: {
      campaignRecommendation: true,
      personaGeneration: true,
      personaBasedMessaging: true,
      brandSearch: true,
      policyCatalog: policyLoader.getMetadata(),
      mcp: mcpStatus,
      redis: redisStatus,
      autoSeasonDetection: true,
      autoRegionInference: true,
      sessionTtlSeconds: SESSION_TTL_SECONDS,
      permanentStorage: false,
    },
  });
});

app.get("/api/health", async (req, res) => {
  let mcpStatus = { loaded: true, reachable: false };
  let redisStatus = { loaded: true, reachable: false };

  try {
    await mcpHealthCheck();
    mcpStatus.reachable = true;
  } catch (_) {}

  try {
    const client = await getRedisClient();
    await client.ping();
    redisStatus.reachable = true;
  } catch (_) {}

  res.json({
    ok: true,
    region: REGION,
    modelId: MODEL_ID,
    features: {
      campaignRecommendation: true,
      personaGeneration: true,
      personaBasedMessaging: true,
      brandSearch: true,
      policyCatalog: policyLoader.getMetadata(),
      mcp: mcpStatus,
      redis: redisStatus,
      autoSeasonDetection: true,
      autoRegionInference: true,
      sessionTtlSeconds: SESSION_TTL_SECONDS,
      permanentStorage: false,
    },
  });
});

app.get("/api/mcp/tools", async (req, res) => {
  try {
    const tools = await listMcpTools();
    res.json({ ok: true, tools });
  } catch (error) {
    console.error("mcp tools error:", error);
    res.status(500).json({ ok: false, error: String(error?.message || error) });
  }
});

// v1.4: 브랜드홈 검색 — 저장된 현대차 이미지/슬로건 검색 (이미지 생성 대체)
app.get("/api/brand-assets/search", (req, res) => {
  try {
    const results = policyLoader.searchBrandAssets({
      query: req.query.q || req.query.query || "",
      product: req.query.product || "",
      season: req.query.season || "",
      channel: req.query.channel || "",
      limit: Math.min(parseInt(req.query.limit, 10) || 12, 30),
    });
    res.json({ ok: true, count: results.length, assets: results });
  } catch (error) {
    console.error("brand-assets search error:", error);
    res.status(500).json({ ok: false, error: String(error?.message || error) });
  }
});

app.get("/api/brand-assets", (req, res) => {
  res.json({
    ok: true,
    assets: policyLoader.getBrandAssets(),
    slogans: policyLoader.getBrandSlogans(),
  });
});

app.post("/api/console/chat", async (req, res) => {
  try {
    const rawContext = req.body?.context || {};
    const userInput = req.body?.userInput || "";
    const incomingMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const sessionId = ensureSessionId(req.body?.sessionId || rawContext?.sessionId);

    const existingSession = await getSession(sessionId);
    const context = mergeContextWithSession(rawContext, existingSession);

    const lang = getLanguageFromContext(context, userInput);
    const channelContext = buildChannelContext(context);
    const temporalContext = buildTemporalContext(userInput);
    const regionContext = buildRegionContext(context);
    const productCheck = detectMissingCampaignInfo(context, userInput);

    // v1.4(기획서 §3.1): 국가별 Persona/Marketing Context 해석
    const marketingContext = policyLoader.getMarketingContext(
      regionContext?.inferredRegion,
      regionContext?.country
    );

    const inferredContext = {
      temporal: temporalContext,
      region: regionContext,
      product: productCheck.productInfo,
      channel: channelContext,
      marketing: marketingContext,
    };

    const campaignSuggestion = suggestCampaignTheme({
      channelContext,
      temporalContext,
      regionContext,
      productInfo: productCheck.productInfo,
    });

    const selectedPersonaFromContext = normalizeSelectedPersona(
      context?.selectedPersona || null
    );

    const selectedPersonaFromHistory = findSelectedPersonaFromInput(
      userInput,
      context?.personas || []
    );

    const selectedPersona =
      selectedPersonaFromContext || selectedPersonaFromHistory || null;

    const wantsBrandSearch = detectBrandSearchIntent(userInput);
    const wantsImage = wantsBrandSearch; // v1.4: 기존 wantsImage 게이팅 재사용(브랜드 검색으로 대체)
    const wantsPersonaGeneration =
      detectPersonaIntent(userInput) && !detectPersonaBasedCopyIntent(userInput, context);
    const wantsPersonaBasedCopy = detectPersonaBasedCopyIntent(userInput, context);
    const wantsCampaignRecommendation = detectCampaignRecommendationIntent(userInput);

    // v1.4 신규: 슬래시 스킬 커맨드 (/product, /channel ...) — 최우선 라우팅
    const slashCommand = parseSlashCommand(userInput);

    // v1.3 신규: settings intent 감지 (persona/copy/image 인텐트가 우선)
    // v1.4: 슬래시 커맨드가 있으면 그것을 settings intent로 강제 지정 (게이팅 무시)
    const settingsIntent = slashCommand
      ? {
          operation: slashCommand.operation,
          category: slashCommand.category,
          confidence: "high",
          requiresPassword:
            slashCommand.operation === "update" ||
            slashCommand.operation === "delete",
          __slash: slashCommand,
        }
      : !wantsPersonaGeneration && !wantsPersonaBasedCopy && !wantsImage
        ? detectSettingsIntent(userInput, {
            productAliases: policyLoader.getProductAliases(),
          })
        : null;

    const messages = [
      ...(existingSession?.recentMessages || []),
      ...incomingMessages,
    ].slice(-10);

    // ================================================================
    // v1.3: Settings CRUD (채팅 CRUD)
    // ================================================================
    if (settingsIntent) {
      const category = settingsIntent.category;
      const op = settingsIntent.operation;

      // 현재 항목 목록 받기 (LLM 추출에 사용)
      let currentItems = [];
      try {
        if (category === "channels") currentItems = policyLoader.getChannels();
        else if (category === "products") currentItems = policyLoader.getProducts();
        else if (category === "regions") currentItems = policyLoader.getRegions();
        else if (category === "seasons") currentItems = policyLoader.getSeasons();
        else if (category === "themes") currentItems = policyLoader.getCampaignThemes();
        else if (category === "personas") currentItems = policyLoader.getPersonasLibrary();
      } catch (_) {}

      // READ는 즉시 응답 (미리보기 불필요)
      if (op === "read") {
        const summary = currentItems.slice(0, 20).map((it, i) => {
          const name =
            (it.displayName && (it.displayName.ko || it.displayName.en)) ||
            it.name || it.label || it.id;
          return `${i + 1}. ${name}${it.id ? ` (${it.id})` : ""}${it.enabled === false ? " [비활성]" : ""}`;
        }).join("\n");

        const response = buildStandardResponse({
          sessionId,
          assistantMessage:
            lang === "ko"
              ? `현재 ${category} 카테고리에 ${currentItems.length}개 등록되어 있습니다:\n\n${summary}\n\n수정/삭제는 패스워드가 필요합니다.`
              : `Currently ${currentItems.length} items registered in ${category}:\n\n${summary}`,
          responseLanguage: lang,
          actions: [],
          followUp:
            lang === "ko"
              ? "카드를 클릭하거나 '그랜저 등록해줘' 같이 말해주세요."
              : "Click a card or say something like 'Register Grandeur'.",
          personas: context?.personas || [],
          selectedPersona,
          image: null,
          inferredContext,
          needsConfirmation: false,
          missingFields: [],
          campaignSuggestion,
        });

        await persistResponseToSession({
          sessionId,
          existingSession,
          context,
          userInput,
          response,
        });

        return res.json(response);
      }

      // CREATE / UPDATE / DELETE: LLM으로 파라미터 추출 → 미리보기 카드 응답
      // v1.4: 슬래시 커맨드면 args를 추출 입력으로 사용
      const extractionInput =
        settingsIntent.__slash && settingsIntent.__slash.args
          ? settingsIntent.__slash.args
          : userInput;
      const extractPrompt = buildExtractionPrompt({
        userInput: extractionInput,
        intent: settingsIntent,
        currentItems,
        contextHint: JSON.stringify({
          selectedPersona: context?.selectedPersona || null,
        }),
      });

      if (!extractPrompt) {
        const response = buildStandardResponse({
          sessionId,
          assistantMessage:
            lang === "ko"
              ? "해당 카테고리는 아직 채팅 CRUD를 지원하지 않습니다. Settings 페이지에서 편집해 주세요."
              : "This category is not supported for chat CRUD yet.",
          responseLanguage: lang,
          actions: [],
          followUp: "",
          personas: context?.personas || [],
          selectedPersona,
          image: null,
          inferredContext,
          needsConfirmation: false,
          missingFields: [],
          campaignSuggestion,
        });
        return res.json(response);
      }

      let extracted;
      try {
        const raw = await callBedrock(extractPrompt);
        extracted = safeJsonParse(raw);
      } catch (err) {
        console.error("[settings-intent] LLM extraction failed:", err.message);
        extracted = null;
      }

      if (!extracted || !extracted.operation) {
        const response = buildStandardResponse({
          sessionId,
          assistantMessage:
            lang === "ko"
              ? "요청을 이해했지만 필요한 정보를 추출하지 못했습니다. 좀 더 구체적으로 말씀해주세요."
              : "I understood but couldn't extract required fields. Please be more specific.",
          responseLanguage: lang,
          actions: [],
          followUp:
            lang === "ko"
              ? "예: '그랜저 등록해줘 — 한글명은 그랜저, 카테고리 Sedan, 지역 KR'"
              : "Example: 'Register Grandeur — Sedan category, sold in KR'",
          personas: context?.personas || [],
          selectedPersona,
          image: null,
          inferredContext,
          needsConfirmation: false,
          missingFields: [],
          campaignSuggestion,
        });
        return res.json(response);
      }

      // 미리보기 카드 응답
      const previewAction = {
        type: "settings_operation",
        operation: extracted.operation,
        category: extracted.category || category,
        targetId: extracted.targetId || null,
        payload: extracted.payload || null,
        patch: extracted.patch || null,
        summary: extracted.summary || "",
        requiresPassword: settingsIntent.requiresPassword,
        requiresConfirmation: true,
      };

      const opLabel = { create: "추가", update: "수정", delete: "삭제", read: "조회" }[extracted.operation] || extracted.operation;

      const response = buildStandardResponse({
        sessionId,
        assistantMessage:
          lang === "ko"
            ? `${category} 카테고리에 ${opLabel} 작업을 준비했습니다.\n\n${extracted.summary || ""}\n\n아래 미리보기를 확인하시고 승인해주세요.${settingsIntent.requiresPassword ? "\n⚠️ 수정/삭제는 패스워드 입력이 필요합니다." : ""}`
            : `Prepared ${opLabel} on ${category}.\n\n${extracted.summary || ""}\n\nPlease review the preview and confirm.`,
        responseLanguage: lang,
        actions: [previewAction],
        followUp: "",
        personas: context?.personas || [],
        selectedPersona,
        image: null,
        inferredContext,
        needsConfirmation: true,
        missingFields: [],
        campaignSuggestion,
      });

      await persistResponseToSession({
        sessionId,
        existingSession,
        context,
        userInput,
        response,
      });

      return res.json(response);
    }

    if (wantsCampaignRecommendation) {
      const missingFields = [];
      if (productCheck.needsProduct) missingFields.push("product");

      const confirmationNeeded = needsContextConfirmation(
        regionContext,
        temporalContext,
        productCheck
      );

      let response;

      if (productCheck.needsProduct) {
        response = buildStandardResponse({
          sessionId,
          assistantMessage:
            lang === "ko"
              ? `현재 ${channelContext.name} 채널 기준으로 ${localizeSeason(temporalContext.season, lang)} 시즌 캠페인을 먼저 제안할 수 있습니다. 지역은 ${regionContext.inferredRegion}로 추정하고 있어요. 다만 어떤 차량 기준인지 먼저 확인이 필요합니다.`
              : `I can recommend a ${temporalContext.season} campaign for the ${channelContext.name} channel. I am currently inferring the region as ${regionContext.inferredRegion}, but I first need to know which vehicle or product this is for.`,
          responseLanguage: lang,
          actions: [],
          followUp:
            lang === "ko"
              ? "어떤 차량에 대한 캠페인을 할까요? 예: 팰리세이드, 캐스퍼, 아이오닉 5, 넥쏘, 전기차, 수소차"
              : "Which vehicle or product is this campaign for? For example: Palisade, Casper, IONIQ 5, NEXO, EV, or hydrogen vehicle.",
          personas: context?.personas || [],
          selectedPersona: selectedPersona || null,
          image: null,
          inferredContext,
          needsConfirmation: confirmationNeeded,
          missingFields,
          campaignSuggestion,
        });

        await persistResponseToSession({
          sessionId,
          existingSession,
          context,
          userInput,
          response,
        });

        return res.json(response);
      }

      response = buildStandardResponse({
        sessionId,
        assistantMessage:
          lang === "ko"
            ? `현재 기준으로는 ${channelContext.name} 채널, ${localizeSeason(temporalContext.season, lang)} 시즌, ${regionContext.confidence === "high" ? regionContext.inferredRegion : `${regionContext.inferredRegion} 추정`} 지역, ${campaignSuggestion.product} 상품에 맞춰 "${campaignSuggestion.displayTheme}" 방향의 캠페인이 적절합니다.`
            : `Based on the current context, a "${campaignSuggestion.recommendedTheme}" campaign is a strong fit for the ${channelContext.name} channel, ${temporalContext.season} season, ${regionContext.inferredRegion} region, and ${campaignSuggestion.product}.`,
        responseLanguage: lang,
        actions: [],
        followUp:
          lang === "ko"
            ? "👇 아래 카드에서 다음 단계를 선택하세요. (AI Copywriter 생성은 선택사항)"
            : "👇 Pick a next step from the cards below. (AI Copywriter generation is optional)",
        personas: context?.personas || [],
        selectedPersona: selectedPersona || null,
        image: null,
        inferredContext,
        needsConfirmation: confirmationNeeded,
        missingFields: [],
        campaignSuggestion,
        cards: buildFlowCards({
          stage: "campaign",
          lang,
          product: campaignSuggestion?.product,
        }),
      });

      await persistResponseToSession({
        sessionId,
        existingSession,
        context,
        userInput,
        response,
      });

      return res.json(response);
    }

    if (wantsBrandSearch) {
      // v1.4: 이미지 생성 대신 브랜드홈 검색 (기획서 §6 Brand Asset Recommendation)
      // 2단계 플로우: (1) 태그/키워드 칩 제안 → (2) 칩 클릭/직접입력 시 검색 결과
      const bsInput = String(userInput || "").toLowerCase();

      // 검색 트리거 키워드(브랜드홈/이미지/검색 등)를 제거한 "실질 검색어" 추출
      const triggerWords = policyLoader.getIntentKeywords("brand_search").map((k) => k.toLowerCase());
      let residual = bsInput;
      triggerWords.forEach((w) => { residual = residual.split(w).join(" "); });
      // 한/영 공통 filler 제거 (조사 + 영문 검색 플러)
      residual = residual
        .replace(/찾아줘|보여줘|검색해줘|줘|해줘|알려줘/g, " ")
        .replace(/\b(search|find|show|me|for|the|a|an|of|please|images?|pictures?|photos?|brand|home)\b/g, " ")
        .replace(/[.,!?]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      // 1글자 잔여 토큰(예: "s") 제거 — 한글은 1글자도 유의미하므로 영문만 필터
      residual = residual
        .split(" ")
        .filter((tok) => tok.length >= 2 || /[가-훣]/.test(tok))
        .join(" ")
        .trim();

      const hasSpecificQuery = residual.length >= 2;

      // STAGE 1: 실질 검색어가 없으면 추천 칩 제안 (검색 안 함)
      if (!hasSpecificQuery) {
        const chips = policyLoader.getBrandSuggestChips({
          product: campaignSuggestion?.product || (productCheck.productInfo && productCheck.productInfo.id) || "",
          season: temporalContext?.season || "",
          limit: 10,
          lang,
        });

        const response = buildStandardResponse({
          sessionId,
          assistantMessage:
            lang === "ko"
              ? "브랜드홈에서 어떤 이미지를 찾아드릴까요? 아래 추천 키워드를 선택하거나 직접 입력해 주세요."
              : "What kind of brand image are you looking for? Pick a suggested keyword below or type your own.",
          responseLanguage: lang,
          actions: [],
          followUp:
            lang === "ko"
              ? "예: '팰리세이드 여름', '전기차', '가족 캠핑'"
              : "e.g. 'Palisade summer', 'EV', 'family camping'",
          personas: context?.personas || [],
          selectedPersona,
          image: null,
          inferredContext,
          needsConfirmation: false,
          missingFields: [],
          campaignSuggestion,
          brandChips: chips,
        });

        await persistResponseToSession({
          sessionId, existingSession, context, userInput, response,
        });
        return res.json(response);
      }

      // STAGE 2: 실질 검색어로 이미지 검색 (사용자 명시 키워드 우선, 자동 시즌/차종 필터는 적용하지 않음)
      const brandResults = policyLoader.searchBrandAssets({
        query: residual,
        limit: 8,
      });

      // 결과 없으면 빈 배열(“못 찾음” 메시지)
      const finalResults = brandResults;

      const response = buildStandardResponse({
        sessionId,
        assistantMessage:
          lang === "ko"
            ? finalResults.length
              ? `'${residual}' 검색 결과, 브랜드홈에서 ${finalResults.length}개의 이미지를 찾았습니다. 선택하면 좌측 화면에 반영됩니다.`
              : `'${residual}' 에 맞는 브랜드 이미지를 찾지 못했습니다. 다른 키워드로 다시 검색해 주세요.`
            : finalResults.length
              ? `Found ${finalResults.length} brand images for '${residual}'. Pick one to apply to the left form.`
              : `No matching brand images for '${residual}'. Try a different keyword.`,
        responseLanguage: lang,
        actions: [],
        followUp:
          lang === "ko"
            ? "카드를 클릭하면 해당 이미지가 좌측 미디어로 반영됩니다."
            : "Click a card to apply the image to the left-side media field.",
        personas: context?.personas || [],
        selectedPersona,
        image: null,
        inferredContext,
        needsConfirmation: false,
        missingFields: [],
        campaignSuggestion,
        brandAssets: finalResults,
      });

      await persistResponseToSession({
        sessionId, existingSession, context, userInput, response,
      });
      return res.json(response);
    }
    if (wantsPersonaGeneration) {
      const prompt = buildPersonaGenerationPrompt({
        context,
        userInput,
        messages,
        channelContext,
        inferredContext,
        campaignSuggestion,
        regionContext,
        marketingContext,
        lang,
      });

      // v1.4 fix: 영문 페르소나 3개 JSON은 1600 토큰 초과로 잘려 파싱 실패 → 토큰 증설
      let resultText;
      try {
        resultText = await callBedrock(prompt, { maxTokens: 3000 });
      } catch (bedErr) {
        console.error("[persona] callBedrock threw:", bedErr && bedErr.message);
        return res.status(502).json(buildFallbackResponse({ sessionId, context, userInput }));
      }
      const result = safeJsonParse(resultText);

      if (!result) {
        console.error("[persona] JSON parse failed. raw length=", (resultText||"").length, " head=", String(resultText||"").slice(0, 300));
        return res.status(502).json(buildFallbackResponse({ sessionId, context, userInput }));
      }

      const personas = normalizePersonas(result.personas, regionContext, lang);

      // 생성된 마케터 페르소나를 라이브러리에 자동 저장 → 추후 캠페인에서 이름으로 재사용 가능
      try {
        const saveRes = policyLoader.savePersonasToLibrary(personas, {
          region: regionContext?.inferredRegion || context?.region || null,
          product: campaignSuggestion?.product || null,
          channel: channelContext?.id || context?.channel || null,
        });
        if (saveRes && saveRes.saved && saveRes.saved.length) {
          console.log(`[persona] saved ${saveRes.saved.length} persona(s) to library`);
        }
      } catch (saveErr) {
        console.error("[persona] library save failed:", saveErr && saveErr.message);
      }

      const response = buildStandardResponse({
        sessionId,
        assistantMessage: String(result.assistantMessage || "").trim(),
        responseLanguage: String(result.responseLanguage || lang).trim(),
        actions: [],
        // v1.4: 단계 가이드 — 페르소나 카드를 골라 문구 작성으로 진행하도록 안내
        followUp:
          lang === "ko"
            ? "👇 아래에서 AI Copywriter를 선택하면 해당 톤·문체로 메시지 문구를 작성해드려요."
            : "👇 Select an AI Copywriter below and I'll write copy in that voice/tone.",
        personas,
        selectedPersona: null,
        image: null,
        inferredContext,
        needsConfirmation: false,
        missingFields: [],
        campaignSuggestion,
        // v1.4: 페르소나 선택 카드만 노출(중복 flow_cards 제거)
      });

      await persistResponseToSession({
        sessionId,
        existingSession,
        context: { ...context, personas },
        userInput,
        response,
      });

      return res.json(response);
    }

    if (wantsPersonaBasedCopy && selectedPersona) {
      const prompt = buildMessageGenerationPrompt({
        context,
        userInput,
        messages,
        channelContext,
        selectedPersona,
        inferredContext,
        campaignSuggestion,
        brandGuideline: policyLoader.getBrandGuideline(
          regionContext?.inferredRegion || context?.region || "global"
        ),
      });

      const resultText = await callBedrock(prompt, { maxTokens: 2600 });
      const result = safeJsonParse(resultText);

      if (!result) {
        return res.status(502).json(buildFallbackResponse({ sessionId, context, userInput }));
      }

      const normalizedActions = normalizeActions(result.actions).map((action) => {
        if (action.type !== "fill_form") return action;

        const fields = { ...(action.fields || {}) };
        fields.templateName =
          fields.templateName && fields.templateName.trim()
            ? buildTemplateName({
                regionContext,
                channelContext,
                product: campaignSuggestion?.product,
                temporalContext,
                objective: campaignSuggestion?.recommendedObjective,
                persona: selectedPersona,
              })
            : buildTemplateName({
                regionContext,
                channelContext,
                product: campaignSuggestion?.product,
                temporalContext,
                objective: campaignSuggestion?.recommendedObjective,
                persona: selectedPersona,
              });

        return {
          ...action,
          fields,
        };
      });

      const response = buildStandardResponse({
        sessionId,
        assistantMessage: String(result.assistantMessage || "").trim(),
        responseLanguage: String(result.responseLanguage || lang).trim(),
        actions: normalizedActions,
        // v1.4: 메시지 완성 단계 — 다음 액션 명확히 안내 (STEP 3/3)
        followUp:
          lang === "ko"
            ? "✅ 좌측 화면에 반영했어요. 다음으로 브랜드 이미지를 추가하거나, 다른 AI Copywriter 톤으로 다시 작성할 수 있어요."
            : "✅ Applied to the left form. Next, add a brand image or rewrite with another AI Copywriter tone.",
        // v1.4: 페르소나 카드 재노출 방지 — personas 빈 배열로 전송
        personas: [],
        selectedPersona: normalizeSelectedPersona(
          result.selectedPersona || selectedPersona
        ),
        image: null,
        inferredContext,
        needsConfirmation: false,
        missingFields: [],
        campaignSuggestion,
        // v1.5: 다음 단계를 전부 카드로 — 다듬기/톤변경/브랜드이미지
        cards: buildNextStepCards({
          stage: "copy",
          lang,
          hasSelectedPersona: true,
          hasDraft: true,
          product: campaignSuggestion?.product,
        }),
      });

      await persistResponseToSession({
        sessionId,
        existingSession,
        context,
        userInput,
        response,
      });

      return res.json(response);
    }

    const prompt = buildGeneralPrompt({
      context,
      userInput,
      messages,
      channelContext,
      inferredContext,
      campaignSuggestion,
    });

    const resultText = await callBedrock(prompt);
    const result = safeJsonParse(resultText);

    if (!result) {
      return res.status(502).json(buildFallbackResponse({ sessionId, context, userInput }));
    }

    // v1.5: 일반 응답에도 다음 액션 카드를 붙여 전 시나리오를 카드형으로 진행
    const generalPersonasOut = normalizePersonas(result.personas, regionContext, lang);
    const generalHasDraft = (() => {
      const f = (context && context.form) || context || {};
      return Boolean((f.templateName && String(f.templateName).trim()) || (f.body && String(f.body).trim()));
    })();
    // LLM이 이미 페르소나 카드를 내보내면 중복 방지로 flow 카드는 생략
    const generalCards =
      generalPersonasOut.length > 0
        ? []
        : buildNextStepCards({
            stage: "general",
            lang,
            hasSelectedPersona: !!selectedPersona,
            hasDraft: generalHasDraft,
            product: campaignSuggestion?.product,
          });

    const response = buildStandardResponse({
      sessionId,
      assistantMessage: String(result.assistantMessage || "").trim(),
      responseLanguage: String(result.responseLanguage || lang).trim(),
      actions: normalizeActions(result.actions),
      followUp: String(result.followUp || "").trim(),
      personas: generalPersonasOut,
      selectedPersona: normalizeSelectedPersona(result.selectedPersona),
      image: null,
      inferredContext,
      needsConfirmation: false,
      missingFields: [],
      campaignSuggestion,
      cards: generalCards,
    });

    await persistResponseToSession({
      sessionId,
      existingSession,
      context,
      userInput,
      response,
    });

    return res.json(response);
  } catch (error) {
    console.error("console chat error:", error);

    const lang = getLanguageFromContext(
      req.body?.context,
      req.body?.userInput
    );

    const sessionId = ensureSessionId(req.body?.sessionId || req.body?.context?.sessionId);

    return res.status(500).json(
      buildStandardResponse({
        sessionId,
        assistantMessage:
          lang === "ko"
            ? "죄송합니다. 캠페인 추천, AI Copywriter 생성, 또는 메시지 생성 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요."
            : "Sorry, there was a problem generating the campaign recommendation, personas, or messages. Please try again in a moment.",
        responseLanguage: lang,
        actions: [],
        followUp:
          lang === "ko"
            ? "예: '지금 시즌에 맞는 WhatsApp 캠페인 추천해줘', 'AI Copywriter 3개 만들어줘', 또는 '두 번째 AI Copywriter로 좌측 메시지를 작성해줘'"
            : "For example: 'Recommend a seasonal WhatsApp campaign', 'Generate 3 personas for a test-drive campaign', or 'Write the left-panel message using the second persona.'",
        personas: [],
        selectedPersona: null,
        image: null,
        inferredContext: null,
        needsConfirmation: false,
        missingFields: [],
        campaignSuggestion: null,
      })
    );
  }
});

app.listen(port, () => {
  console.log(`AI panel API listening on ${port}`);
  console.log(`Region: ${REGION}`);
  console.log(`Model: ${MODEL_ID}`);
  console.log(`Redis session TTL: ${SESSION_TTL_SECONDS}s`);
});