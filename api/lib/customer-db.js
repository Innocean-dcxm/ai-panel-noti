const path = require("path");
const Database = require("better-sqlite3");

const DB_PATH = path.join(
  __dirname,
  "..",
  "data",
  "customer",
  "customer_master.db"
);

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH, { readonly: true });
  }
  return db;
}

/* -------------------------------------------------- */
/* 기본 카운트                                         */
/* -------------------------------------------------- */

function countAllCustomers() {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS count FROM customers`)
    .get();
  return row?.count || 0;
}

function countByFieldValue(field, value) {
  const allowedFields = new Set([
    "journey_stage",
    "interest_model_type",
    "preferred_channel",
    "consent_sms",
    "consent_email",
    "consent_push",
    "consent_kakao",
    "segment_tag",
    "vehicle_usage",
    "gender",
    "province",
    "city",
    "recent_open",
    "recent_click",
    "recent_conversion"
  ]);

  if (!allowedFields.has(field)) return null;

  const stmt = getDb().prepare(
    `SELECT COUNT(*) AS count FROM customers WHERE "${field}" = ?`
  );

  const row = stmt.get(value);
  return row?.count || 0;
}

function countLike(field, keyword) {
  const allowedFields = new Set([
    "interest_model_type",
    "interest_features",
    "segment_tag",
    "vehicle_model",
    "preferred_channel",
    "journey_stage",
    "province",
    "city",
    "life_event",
    "vehicle_usage"
  ]);

  if (!allowedFields.has(field)) return null;

  const stmt = getDb().prepare(
    `SELECT COUNT(*) AS count FROM customers WHERE "${field}" LIKE ?`
  );

  const row = stmt.get(`%${keyword}%`);
  return row?.count || 0;
}

function countNumericGreaterThan(field, threshold = 0) {
  const allowedFields = new Set([
    "quote_count",
    "testdrive_count",
    "consult_count",
    "brand_score"
  ]);

  if (!allowedFields.has(field)) return null;

  const row = getDb()
    .prepare(`
      SELECT COUNT(*) AS count
      FROM customers
      WHERE CAST(COALESCE("${field}", '0') AS INTEGER) > ?
    `)
    .get(threshold);

  return row?.count || 0;
}

/* -------------------------------------------------- */
/* 샘플 조회                                           */
/* -------------------------------------------------- */

function sampleCustomers(whereClause = "", params = [], limit = 5) {
  const stmt = getDb().prepare(`
    SELECT
      customer_id,
      name,
      gender,
      province,
      city,
      journey_stage,
      interest_model_type,
      interest_features,
      preferred_channel,
      consent_sms,
      consent_email,
      consent_push,
      consent_kakao,
      quote_count,
      testdrive_count,
      consult_count,
      recent_open,
      recent_click,
      recent_conversion,
      segment_tag
    FROM customers
    ${whereClause}
    LIMIT ?
  `);

  return stmt.all(...params, limit);
}

/* -------------------------------------------------- */
/* 요약                                                */
/* -------------------------------------------------- */

function summarizeJourneyStage() {
  const stmt = getDb().prepare(`
    SELECT journey_stage, COUNT(*) AS count
    FROM customers
    GROUP BY journey_stage
    ORDER BY count DESC
    LIMIT 20
  `);

  return stmt.all();
}

function summarizePreferredChannel() {
  const stmt = getDb().prepare(`
    SELECT preferred_channel, COUNT(*) AS count
    FROM customers
    GROUP BY preferred_channel
    ORDER BY count DESC
    LIMIT 20
  `);

  return stmt.all();
}

/* -------------------------------------------------- */
/* 자연어 intent 감지                                  */
/* -------------------------------------------------- */

function detectCustomerDbIntent(userInput) {
  const text = String(userInput || "").toLowerCase();

  if (
    text.includes("고객 수") ||
    text.includes("몇 명") ||
    text.includes("모수") ||
    text.includes("얼마나 있어") ||
    text.includes("how many") ||
    text.includes("count")
  ) {
    return "count";
  }

  if (
    text.includes("요약") ||
    text.includes("특성") ||
    text.includes("summary") ||
    text.includes("profile")
  ) {
    return "summary";
  }

  if (
    text.includes("샘플") ||
    text.includes("예시") ||
    text.includes("example") ||
    text.includes("sample")
  ) {
    return "sample";
  }

  if (
    text.includes("+") ||
    text.includes(" and ") ||
    text.includes("조건") ||
    text.includes("세그먼트")
  ) {
    return "segment";
  }

  return null;
}

/* -------------------------------------------------- */
/* 복합 세그먼트 조건 추출                             */
/* -------------------------------------------------- */

function extractSegmentConditions(userInput) {
  const text = String(userInput || "").toLowerCase();
  const conditions = [];

  // SUV 관심
  if (text.includes("suv")) {
    conditions.push({
      label: "SUV 관심",
      type: "like",
      field: "interest_model_type",
      value: "%SUV%"
    });
  }

  // EV 관심
  if (text.includes("ev") || text.includes("전기차")) {
    conditions.push({
      label: "EV 관심",
      type: "like",
      field: "interest_model_type",
      value: "%EV%"
    });
  }

  // 시승 경험 / 시승 관심
  if (text.includes("시승") || text.includes("test drive")) {
    conditions.push({
      label: "시승 경험 있음",
      type: "numeric",
      field: "testdrive_count",
      operator: ">",
      value: 0
    });
  }

  // 견적 경험
  if (text.includes("견적") || text.includes("quote")) {
    conditions.push({
      label: "견적 경험 있음",
      type: "numeric",
      field: "quote_count",
      operator: ">",
      value: 0
    });
  }

  // 상담 경험
  if (text.includes("상담") || text.includes("consult")) {
    conditions.push({
      label: "상담 경험 있음",
      type: "numeric",
      field: "consult_count",
      operator: ">",
      value: 0
    });
  }

  // 최근 클릭
  if (text.includes("최근 클릭") || text.includes("클릭 고객") || text.includes("recent click")) {
    conditions.push({
      label: "최근 클릭 고객",
      type: "equal",
      field: "recent_click",
      value: "Y"
    });
  }

  // 최근 오픈
  if (text.includes("오픈") || text.includes("opened") || text.includes("recent open")) {
    conditions.push({
      label: "최근 오픈 고객",
      type: "equal",
      field: "recent_open",
      value: "Y"
    });
  }

  // 최근 전환
  if (text.includes("전환") || text.includes("conversion")) {
    conditions.push({
      label: "최근 전환 고객",
      type: "equal",
      field: "recent_conversion",
      value: "Y"
    });
  }

  // VIP
  if (text.includes("vip")) {
    conditions.push({
      label: "VIP 고객",
      type: "like",
      field: "segment_tag",
      value: "%VIP%"
    });
  }

  // 리드
  if (text.includes("리드") || text.includes("lead")) {
    conditions.push({
      label: "Lead 단계",
      type: "like",
      field: "journey_stage",
      value: "%lead%"
    });
  }

  // 휴면
  if (text.includes("휴면") || text.includes("inactive")) {
    conditions.push({
      label: "휴면 고객",
      type: "like",
      field: "journey_stage",
      value: "%inactive%"
    });
  }

  // 카카오 선호
  if (text.includes("카카오") || text.includes("kakao")) {
    conditions.push({
      label: "카카오 선호/동의",
      type: "equal",
      field: "consent_kakao",
      value: "Y"
    });
  }

  // SMS 동의
  if (text.includes("sms")) {
    conditions.push({
      label: "SMS 동의",
      type: "equal",
      field: "consent_sms",
      value: "Y"
    });
  }

  // 이메일 동의
  if (text.includes("이메일") || text.includes("email")) {
    conditions.push({
      label: "이메일 동의",
      type: "equal",
      field: "consent_email",
      value: "Y"
    });
  }

  // 앱푸시 동의
  if (text.includes("앱푸시") || text.includes("push")) {
    conditions.push({
      label: "앱푸시 동의",
      type: "equal",
      field: "consent_push",
      value: "Y"
    });
  }

  return conditions;
}

function buildWhereClause(conditions) {
  if (!conditions.length) {
    return { clause: "", params: [] };
  }

  const clauses = [];
  const params = [];

  conditions.forEach((cond) => {
    if (cond.type === "like") {
      clauses.push(`"${cond.field}" LIKE ?`);
      params.push(cond.value);
    }

    if (cond.type === "equal") {
      clauses.push(`"${cond.field}" = ?`);
      params.push(cond.value);
    }

    if (cond.type === "numeric") {
      clauses.push(
        `CAST(COALESCE("${cond.field}", '0') AS INTEGER) ${cond.operator} ?`
      );
      params.push(cond.value);
    }
  });

  return {
    clause: "WHERE " + clauses.join(" AND "),
    params
  };
}

function querySegment(conditions, limit = 5) {
  const database = getDb();
  const { clause, params } = buildWhereClause(conditions);

  const countRow = database
    .prepare(`
      SELECT COUNT(*) AS count
      FROM customers
      ${clause}
    `)
    .get(...params);

  const samples = database
    .prepare(`
      SELECT
        customer_id,
        name,
        gender,
        province,
        city,
        journey_stage,
        interest_model_type,
        preferred_channel,
        quote_count,
        testdrive_count,
        consult_count,
        recent_open,
        recent_click,
        recent_conversion,
        segment_tag
      FROM customers
      ${clause}
      LIMIT ?
    `)
    .all(...params, limit);

  return {
    count: countRow?.count || 0,
    samples,
    whereClause: clause,
    params
  };
}

/* -------------------------------------------------- */
/* GCP 추천 힌트                                       */
/* -------------------------------------------------- */

function suggestGcpHintFromCustomerInput(userInput) {
  const lower = String(userInput || "").toLowerCase();

  if (
    (lower.includes("리드") || lower.includes("lead")) &&
    (lower.includes("관심 차종 없는") || lower.includes("voi 없는"))
  ) {
    return {
      suggestedCampaignCode: "GCP_3_LD",
      reason: "관심 차종이 없는 신규 리드 세그먼트"
    };
  }

  if (lower.includes("시승") || lower.includes("test drive")) {
    return {
      suggestedCampaignCode: "GCP_4_OPT",
      reason: "시승 예약/리마인드 관련 세그먼트"
    };
  }

  if (lower.includes("견적") || lower.includes("quote")) {
    return {
      suggestedCampaignCode: "GCP_3_OPT",
      reason: "견적/상담 이후 시승 유도 관련 세그먼트"
    };
  }

  if (
    lower.includes("계약") ||
    lower.includes("전환") ||
    lower.includes("conversion")
  ) {
    return {
      suggestedCampaignCode: "GCP_7_OPT",
      reason: "시승 이후 계약 유도 또는 전환 강화 세그먼트"
    };
  }

  if (lower.includes("휴면") || lower.includes("inactive")) {
    return {
      suggestedCampaignCode: "GCP_8_OPT",
      reason: "재접점/윈백 성격이 강한 세그먼트"
    };
  }

  return null;
}

/* -------------------------------------------------- */
/* MAIN: LLM에 전달될 DB context                       */
/* -------------------------------------------------- */

function buildCustomerDbContext(userInput) {
  const text = String(userInput || "");
  const lower = text.toLowerCase();
  const intent = detectCustomerDbIntent(text);

  const result = {
    used: false,
    intent,
    summary: {},
    sample: [],
    segment: null,
    gcpHint: suggestGcpHintFromCustomerInput(text)
  };

  // 1) 복합 세그먼트 우선
  const segmentConditions = extractSegmentConditions(text);
  if (segmentConditions.length >= 2) {
    const segmentResult = querySegment(segmentConditions, 5);

    result.used = true;
    result.intent = "segment";
    result.summary.totalCustomers = countAllCustomers();
    result.summary.segmentCount = segmentResult.count;
    result.segment = {
      conditions: segmentConditions,
      count: segmentResult.count
    };
    result.sample = segmentResult.samples;

    return result;
  }

  // 2) 아무 intent 없으면 종료
  if (!intent) {
    return result;
  }

  result.used = true;
  result.summary.totalCustomers = countAllCustomers();

  // 채널 동의
  if (lower.includes("sms")) {
    result.summary.smsConsentYes = countByFieldValue("consent_sms", "Y");
  }

  if (lower.includes("email") || lower.includes("이메일")) {
    result.summary.emailConsentYes = countByFieldValue("consent_email", "Y");
  }

  if (lower.includes("push") || lower.includes("앱푸시")) {
    result.summary.pushConsentYes = countByFieldValue("consent_push", "Y");
  }

  if (lower.includes("카카오") || lower.includes("kakao")) {
    result.summary.kakaoConsentYes = countByFieldValue("consent_kakao", "Y");
  }

  // 시승
  if (lower.includes("시승") || lower.includes("test drive")) {
    result.summary.testdriveInterested = countNumericGreaterThan("testdrive_count", 0);
    result.sample = sampleCustomers(
      `WHERE CAST(COALESCE(testdrive_count, '0') AS INTEGER) > 0`,
      [],
      5
    );
  }

  // SUV
  else if (lower.includes("suv")) {
    result.summary.suvInterested = countLike("interest_model_type", "SUV");
    result.sample = sampleCustomers(
      `WHERE interest_model_type LIKE ?`,
      [`%SUV%`],
      5
    );
  }

  // 휴면
  else if (lower.includes("inactive") || lower.includes("휴면")) {
    result.summary.inactiveCustomers = countLike("journey_stage", "inactive");
    result.sample = sampleCustomers(
      `WHERE journey_stage LIKE ?`,
      [`%inactive%`],
      5
    );
  }

  // VIP
  else if (lower.includes("vip")) {
    result.summary.vipCustomers = countLike("segment_tag", "VIP");
    result.sample = sampleCustomers(
      `WHERE segment_tag LIKE ?`,
      [`%VIP%`],
      5
    );
  }

  // 리드
  else if (lower.includes("lead") || lower.includes("리드")) {
    result.summary.leadCustomers = countLike("journey_stage", "lead");
    result.sample = sampleCustomers(
      `WHERE journey_stage LIKE ?`,
      [`%lead%`],
      5
    );
  }

  // 요약
  else if (intent === "summary") {
    result.summary.journeyStageTop = summarizeJourneyStage();
    result.summary.preferredChannelTop = summarizePreferredChannel();
  }

  return result;
}

module.exports = {
  buildCustomerDbContext,
};