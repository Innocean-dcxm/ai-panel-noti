/**
 * Settings Intent Detector & Parameter Extractor
 * ---------------------------------------------------------------
 * 채팅에서 정책 CRUD 인텐트를 감지하고, LLM으로 파라미터를 추출.
 *
 * 감지 결과:
 *   { operation: "create"|"read"|"update"|"delete",
 *     category: "channels"|"products"|"regions"|"seasons"|
 *               "themes"|"personas"|"name-pools"|"intents",
 *     confidence: "high"|"medium"|"low" }
 *
 * 파라미터 추출:
 *   LLM(Bedrock)을 이용해 사용자 문장 → 구조화된 payload 생성.
 */

const KEYWORDS = {
  // 조작 동사
  create: [
    "등록", "추가", "만들어", "생성", "넣어", "새로", "저장", "입력",
    "add", "create", "register", "new", "save",
  ],
  read: [
    "보여", "조회", "목록", "리스트", "뭐 있", "무슨", "확인",
    "list", "show", "show me", "what are",
  ],
  update: [
    "수정", "변경", "바꿔", "업데이트", "고쳐",
    "update", "modify", "change", "edit",
  ],
  delete: [
    "삭제", "지워", "제거", "비활성", "빼",
    "delete", "remove", "disable", "deactivate",
  ],

  // 카테고리 트리거
  category: {
    channels: ["채널", "channel", "whatsapp", "rcs", "headunit", "카카오", "kakao"],
    products: ["차종", "상품", "제품", "product", "vehicle", "model", "차량"],
    regions: ["지역", "법인", "국가", "region", "country", "market"],
    seasons: ["시즌", "season", "계절"],
    themes: ["테마", "캠페인 테마", "theme", "campaign theme"],
    personas: ["페르소나 라이브러리", "라이브러리", "저장된 페르소나", "persona library", "saved persona"],
    "name-pools": ["이름 풀", "이름풀", "name pool", "이름 후보"],
    intents: ["인텐트", "intent", "키워드", "keyword"],
  },
};

function normalizeText(v) {
  return String(v || "").toLowerCase().trim();
}

function hasAny(text, keywords) {
  return keywords.some((kw) => text.includes(String(kw).toLowerCase()));
}

/**
 * 사용자 문장에서 CRUD 조작 + 카테고리 감지
 */
function detectSettingsIntent(userInput, extras = {}) {
  const text = normalizeText(userInput);
  if (!text) return null;

  // 조작 감지 (우선순위: read > delete > update > create)
  // read 우선: "넌 될었어?", "등록된 네", "목록 보여"
  let operation = null;
  if (hasAny(text, KEYWORDS.read)) operation = "read";
  else if (hasAny(text, KEYWORDS.delete)) operation = "delete";
  else if (hasAny(text, KEYWORDS.update)) operation = "update";
  else if (hasAny(text, KEYWORDS.create)) operation = "create";

  if (!operation) return null;

  // 카테고리 감지 (명시적 키워드)
  let category = null;
  let categoryScore = 0;
  for (const [cat, kws] of Object.entries(KEYWORDS.category)) {
    let score = 0;
    kws.forEach((kw) => {
      if (text.includes(kw.toLowerCase())) score += 1;
    });
    if (score > categoryScore) {
      category = cat;
      categoryScore = score;
    }
  }

  // 명시적 키워드가 없으면 aliases 매칭 시도 (차종 판별)
  if (!category && Array.isArray(extras.productAliases)) {
    const hit = extras.productAliases.find((a) =>
      text.includes(String(a.alias || "").toLowerCase())
    );
    if (hit) {
      category = "products";
      categoryScore = 1;
    }
  }

  // 페르소나 라이브러리 단독 키워드
  if (!category && (text.includes("이 페르소나") || text.includes("위 페르소나"))) {
    category = "personas";
    categoryScore = 1;
  }

  if (!category) return null;

  return {
    operation,
    category,
    confidence: categoryScore >= 2 ? "high" : "medium",
    requiresPassword: operation === "update" || operation === "delete",
  };
}

/**
 * 카테고리별 필드 스키마 (LLM에게 전달할 힌트)
 */
const CATEGORY_SCHEMAS = {
  channels: {
    required: ["id", "name", "displayName", "tone", "templatePrefix"],
    example: {
      id: "kakao",
      name: "KakaoTalk",
      displayName: { ko: "카카오톡", en: "KakaoTalk", ja: "カカオトーク" },
      enabled: true,
      tone: "friendly, warm, community-oriented",
      toneKo: "친근하고 따뜻한 톤",
      recommendedFields: ["templateName", "header", "body", "buttonText"],
      templatePrefix: "kko",
      defaultObjective: "awareness",
      maxBodyLength: 1000,
    },
  },
  products: {
    required: ["id", "name", "displayName", "aliases", "category", "powertrain", "regions"],
    example: {
      id: "grandeur",
      name: "Grandeur",
      displayName: { ko: "그랜저", en: "Grandeur", ja: "グランデール" },
      aliases: ["grandeur", "그랜저", "그렌저", "그랜져"],
      category: "Sedan",
      powertrain: ["gasoline", "hybrid"],
      regions: ["KR"],
      enabled: true,
    },
  },
  regions: {
    required: ["id", "displayName", "countries", "defaultLanguage"],
    example: {
      id: "IN",
      displayName: { ko: "인도", en: "India", ja: "インド" },
      countries: ["IN"],
      timezones: ["asia/kolkata"],
      languages: ["en", "hi"],
      defaultLanguage: "en",
      enabled: true,
    },
  },
  seasons: {
    required: ["id", "displayName", "months"],
    example: {
      id: "spring",
      displayName: { ko: "봄", en: "Spring", ja: "春" },
      months: [3, 4, 5],
      keywords: ["봄", "spring", "outing"],
      enabled: true,
    },
  },
  themes: {
    required: ["id", "channel", "season", "objective", "themeKo", "themeEn"],
    example: {
      id: "kko_summer",
      channel: "kakao",
      season: "summer",
      objective: "rich_promotion",
      themeEn: "{product} summer family beach trip promotion",
      themeKo: "{product} 여름 가족 해변 여행 프로모션",
      personaHint: "family vacation planner",
      enabled: true,
    },
  },
  personas: {
    required: ["id", "displayName", "label", "shortSummary", "motivation", "barrier", "messageAngle", "recommendedCta"],
    example: {
      id: "premium_executive_kr",
      displayName: "도윤",
      name: "도윤",
      label: "45세 대기업 임원",
      shortSummary: "서울 강남 거주, 대기업 임원",
      ageRange: "43-50",
      lifeStage: "임원 승진 이후",
      motivation: "품격 있는 세단",
      barrier: "SUV 트렌드 우려",
      preferredValue: "프리미엄",
      messageAngle: "성공한 사람의 새로운 표준",
      recommendedCta: "프리미엄 시승 예약",
      region: "KR",
      product: "grandeur",
      channel: "whatsapp",
    },
  },
  "name-pools": {
    required: ["id", "names"],
    example: {
      id: "IN",
      displayName: { ko: "인도", en: "India" },
      names: ["Aarav", "Diya", "Vihaan", "Aanya", "Arjun"],
      enabled: true,
    },
  },
  intents: {
    required: ["id", "keywords"],
    example: {
      id: "ab_test_creation",
      displayName: { ko: "A/B 테스트 생성", en: "A/B Test Creation" },
      keywords: ["a/b 테스트", "ab test", "AB테스트", "비교 문구"],
      enabled: true,
    },
  },
};

function getCategorySchema(category) {
  return CATEGORY_SCHEMAS[category] || null;
}

/**
 * LLM에게 파라미터 추출을 요청하는 프롬프트
 */
function buildExtractionPrompt({
  userInput,
  intent,
  currentItems = [],
  contextHint = null,
}) {
  const schema = getCategorySchema(intent.category);
  if (!schema) return null;

  return `
당신은 정책 데이터 편집 어시스턴트입니다.

사용자 요청:
"${userInput}"

작업: ${intent.operation.toUpperCase()}
대상 카테고리: ${intent.category}

${
  intent.operation === "update" || intent.operation === "delete"
    ? "현재 등록된 항목 목록:\n" +
      currentItems.slice(0, 20).map((it, i) =>
        `  ${i + 1}. id=${it.id || it[schema.required[0]]}: ${
          (it.displayName && (it.displayName.ko || it.displayName.en)) || it.name || it.label || ""
        }`
      ).join("\n") + "\n"
    : ""
}

필수 필드: ${schema.required.join(", ")}

정확히 이 JSON 형식으로 응답하세요 (다른 텍스트 포함 금지):

${
  intent.operation === "create"
    ? `{
  "operation": "create",
  "category": "${intent.category}",
  "payload": <아래 예시 참고, 새 항목 데이터>,
  "summary": "<한 줄로 무엇을 추가하는지 요약>"
}`
    : intent.operation === "update"
    ? `{
  "operation": "update",
  "category": "${intent.category}",
  "targetId": "<수정 대상 id>",
  "patch": <변경할 필드만 담긴 오브젝트>,
  "summary": "<한 줄로 무엇을 어떻게 수정하는지>"
}`
    : intent.operation === "delete"
    ? `{
  "operation": "delete",
  "category": "${intent.category}",
  "targetId": "<삭제 대상 id>",
  "summary": "<한 줄로 무엇을 삭제하는지>"
}`
    : `{
  "operation": "read",
  "category": "${intent.category}",
  "summary": "<한 줄로 무엇을 조회하는지>"
}`
}

카테고리 스키마 예시 (payload 참고용):
${JSON.stringify(schema.example, null, 2)}

규칙:
- id는 영문 소문자 + 언더스코어 (숫자 가능).
- 사용자가 명시하지 않은 필드는 합리적 기본값을 채우세요.
- displayName은 가능하면 3개 언어 (ko/en/ja) 다 넣으세요.
- 오탈자 표기까지 aliases에 넣으세요.
- 확실하지 않으면 payload를 최소 필수 필드만 채우고 나머지는 빈 배열/문자열로.

${contextHint ? `추가 컨텍스트:\n${contextHint}\n` : ""}
`.trim();
}

module.exports = {
  detectSettingsIntent,
  getCategorySchema,
  buildExtractionPrompt,
  CATEGORY_SCHEMAS,
};
