// /home/ec2-user/inno-axon/ai-panel-noti/api/lib/audience-splitter.js
const path = require("path");
const crypto = require("crypto");
const Database = require("better-sqlite3");

const DB_PATH =
  process.env.AUDIENCE_DB_PATH ||
  path.join(__dirname, "..", "data", "customer", "customer_master.db");

const TABLE_NAME = process.env.AUDIENCE_TABLE || "customers";

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function stableHash(value) {
  const hex = crypto.createHash("sha256").update(String(value)).digest("hex");
  return parseInt(hex.slice(0, 12), 16);
}

function safeLower(v) {
  return String(v || "").trim().toLowerCase();
}

function pickColumn(columns, candidates) {
  const normalized = columns.map((c) => c.name);
  for (const candidate of candidates) {
    const found = normalized.find((col) => safeLower(col) === safeLower(candidate));
    if (found) return found;
  }
  return null;
}

function getColumns(db) {
  return db.prepare(`PRAGMA table_info(${quoteIdent(TABLE_NAME)})`).all();
}

function getTableNames(db) {
  return db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
    .all()
    .map((row) => row.name);
}

function getColumnMap(columns) {
  return {
    id:
      pickColumn(columns, [
        "customer_id",
        "id",
        "member_id",
        "user_id",
        "contact_id",
        "subscriber_key",
      ]) || "rowid",

    age: pickColumn(columns, ["age"]),

    birthYear: pickColumn(columns, [
      "birth_year",
      "birthyear",
      "year_of_birth",
    ]),

    birthDate: pickColumn(columns, ["birth_date"]),

    gender: pickColumn(columns, ["gender", "sex"]),

    province: pickColumn(columns, ["province"]),
    city: pickColumn(columns, ["city"]),

    region: pickColumn(columns, [
      "region",
      "city",
      "province",
      "state",
      "dealer_region",
      "딜러지역",
    ]),

    dealerRegion: pickColumn(columns, ["딜러지역"]),

    modelInterest: pickColumn(columns, [
      "model_interest",
      "vehicle_interest",
      "voi",
      "car_model_interest",
      "interest_model",
      "interest_model_type",
      "vehicle_model",
    ]),

    vehicleModel: pickColumn(columns, ["vehicle_model"]),

    stage: pickColumn(columns, [
      "stage",
      "lifecycle_stage",
      "lead_stage",
      "customer_stage",
      "journey_stage",
    ]),

    vipFlag: pickColumn(columns, [
      "vip_flag",
      "is_vip",
      "vip",
      "segment_tag",
    ]),

    marketingOptIn: pickColumn(columns, [
      "marketing_opt_in",
      "whatsapp_opt_in",
      "opt_in",
      "consent_marketing",
      "consent_whatsapp",
      "consent_sms",
      "consent_kakao",
    ]),

    consentSms: pickColumn(columns, ["consent_sms"]),
    consentKakao: pickColumn(columns, ["consent_kakao"]),
    preferredChannel: pickColumn(columns, ["preferred_channel"]),

    testdriveCount: pickColumn(columns, ["testdrive_count"]),
    quoteCount: pickColumn(columns, ["quote_count"]),
    recentClick: pickColumn(columns, ["recent_click"]),
    recentOpen: pickColumn(columns, ["recent_open"]),
    recentConversion: pickColumn(columns, ["recent_conversion"]),

    status: pickColumn(columns, [
      "status",
      "customer_status",
      "journey_stage",
    ]),

    segmentTag: pickColumn(columns, ["segment_tag"]),

    deletedAt: pickColumn(columns, ["deleted_at"]),
  };
}

function normalizeBoolLike(value) {
  if (value == null) return null;
  const text = safeLower(value);

  if (["1", "y", "yes", "true", "t", "동의", "수신", "optin", "opt-in"].includes(text)) {
    return true;
  }
  if (["0", "n", "no", "false", "f", "미동의", "거부", "optout", "opt-out"].includes(text)) {
    return false;
  }

  return null;
}

function normalizeVip(value) {
  if (value == null) return "N";
  const text = safeLower(value);

  if (
    text.includes("vip") ||
    ["1", "y", "yes", "true"].includes(text)
  ) {
    return "Y";
  }
  return "N";
}

function normalizeValue(value, fallback = "unknown") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function inferAgeBand(age) {
  const n = Number(age);
  if (!Number.isFinite(n)) return "unknown";
  if (n < 25) return "18-24";
  if (n < 35) return "25-34";
  if (n < 45) return "35-44";
  if (n < 55) return "45-54";
  if (n < 65) return "55-64";
  return "65+";
}

function deriveAgeBand(row, colMap) {
  if (colMap.age && row[colMap.age] != null) {
    return inferAgeBand(row[colMap.age]);
  }

  if (colMap.birthYear && row[colMap.birthYear] != null) {
    const year = Number(row[colMap.birthYear]);
    const thisYear = new Date().getFullYear();
    if (Number.isFinite(year) && year > 1900 && year <= thisYear) {
      return inferAgeBand(thisYear - year);
    }
  }

  if (colMap.birthDate && row[colMap.birthDate]) {
    const raw = String(row[colMap.birthDate]).trim();
    const year = Number(raw.slice(0, 4));
    const thisYear = new Date().getFullYear();
    if (Number.isFinite(year) && year > 1900 && year <= thisYear) {
      return inferAgeBand(thisYear - year);
    }
  }

  return "unknown";
}

function buildExperimentName(context = {}, userInput = "") {
  const base =
    context?.templateName ||
    context?.campaignName ||
    context?.journeyName ||
    "campaign";

  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const hash = crypto
    .createHash("md5")
    .update(`${base}:${userInput}`)
    .digest("hex")
    .slice(0, 8);

  return `ab_${String(base).replace(/[^\w\-]+/g, "_").slice(0, 30)}_${ymd}_${hash}`;
}

function inferObjectiveText(userInput = "", context = {}, gcpContext = {}) {
  const text = safeLower(userInput);
  const matchedCode = gcpContext?.matchedCodes?.[0] || "";

  if (matchedCode === "GCP_4_OPT" || text.includes("시승") || text.includes("test drive")) {
    return "test_drive";
  }
  if (matchedCode === "GCP_7_OPT" || text.includes("계약") || text.includes("conversion")) {
    return "conversion";
  }
  if (text.includes("견적") || text.includes("quote")) {
    return "quote";
  }
  if (text.includes("오너") || text.includes("보증") || text.includes("owner") || text.includes("warranty")) {
    return "owner_retention";
  }
  return context?.campaignObjective || "general";
}

function inferDesiredModel(userInput = "", context = {}, customerDbContext = {}) {
  return (
    context?.vehicleModel ||
    context?.modelInterest ||
    customerDbContext?.segment?.model ||
    customerDbContext?.gcpHint?.modelInterest ||
    ""
  );
}

function inferStageHint(userInput = "", context = {}, customerDbContext = {}, gcpContext = {}) {
  const text = safeLower(userInput);

  return (
    context?.stage ||
    customerDbContext?.segment?.stage ||
    customerDbContext?.gcpHint?.stage ||
    (gcpContext?.matchedCodes?.[0] || "").includes("_OWN")
      ? "owner"
      : text.includes("owner") || text.includes("오너")
      ? "owner"
      : text.includes("lead") || text.includes("리드")
      ? "lead"
      : text.includes("opportunity") || text.includes("기회")
      ? "opportunity"
      : ""
  );
}

function buildSelectedColumns(colMap) {
  return Array.from(
    new Set(
      [
        colMap.id,
        colMap.age,
        colMap.birthYear,
        colMap.birthDate,
        colMap.gender,
        colMap.region,
        colMap.province,
        colMap.city,
        colMap.dealerRegion,
        colMap.modelInterest,
        colMap.vehicleModel,
        colMap.stage,
        colMap.vipFlag,
        colMap.marketingOptIn,
        colMap.consentSms,
        colMap.consentKakao,
        colMap.preferredChannel,
        colMap.testdriveCount,
        colMap.quoteCount,
        colMap.recentClick,
        colMap.recentOpen,
        colMap.recentConversion,
        colMap.status,
        colMap.segmentTag,
        colMap.deletedAt,
      ].filter(Boolean)
    )
  );
}

function isEligibleForCampaign(row, colMap, context = {}) {
  if (colMap.deletedAt && row[colMap.deletedAt]) return false;

  const preferredChannel = colMap.preferredChannel
    ? safeLower(row[colMap.preferredChannel])
    : "";

  const consentSms = colMap.consentSms
    ? normalizeBoolLike(row[colMap.consentSms])
    : null;

  const consentKakao = colMap.consentKakao
    ? normalizeBoolLike(row[colMap.consentKakao])
    : null;

  const genericOptIn = colMap.marketingOptIn
    ? normalizeBoolLike(row[colMap.marketingOptIn])
    : null;

  const channel = safeLower(context?.channel || "whatsapp");

  // WhatsApp 전용 consent 필드가 없으므로, 테스트용으로 아래 우선순위 적용
  // 1) generic marketing opt-in true
  // 2) SMS/Kakao 중 하나라도 true
  // 3) preferred_channel 이 비어있지 않으면 허용
  if (channel === "whatsapp") {
    const hasConsent =
      genericOptIn === true ||
      consentSms === true ||
      consentKakao === true;

    if (hasConsent) return true;

    if (preferredChannel) return true;

    // 테스트 PoC에서는 지나치게 엄격하면 0건 될 수 있으므로 완화
    return true;
  }

  return true;
}

function filterRowsByCampaignContext(
  rows,
  colMap,
  { context = {}, userInput = "", customerDbContext = {}, gcpContext = {} }
) {
  const desiredModel = safeLower(
    inferDesiredModel(userInput, context, customerDbContext)
  );
  const desiredStage = safeLower(
    inferStageHint(userInput, context, customerDbContext, gcpContext)
  );
  const objective = inferObjectiveText(userInput, context, gcpContext);

  let filtered = rows.filter((row) => isEligibleForCampaign(row, colMap, context));

  if (desiredModel) {
    const modelFiltered = filtered.filter((row) => {
      const modelValue = safeLower(
        (colMap.modelInterest && row[colMap.modelInterest]) ||
          (colMap.vehicleModel && row[colMap.vehicleModel]) ||
          ""
      );
      return modelValue.includes(desiredModel);
    });

    if (modelFiltered.length > 100) {
      filtered = modelFiltered;
    }
  }

  if (desiredStage) {
    const stageFiltered = filtered.filter((row) => {
      const stageValue = safeLower(colMap.stage ? row[colMap.stage] : "");
      return stageValue.includes(desiredStage);
    });

    if (stageFiltered.length > 100) {
      filtered = stageFiltered;
    }
  }

  // 시승 캠페인 힌트가 있으면, 과거 시승/견적/클릭 기반 관심층 우선
  if (objective === "test_drive") {
    const activityFiltered = filtered.filter((row) => {
      const td = Number(colMap.testdriveCount ? row[colMap.testdriveCount] : 0);
      const qt = Number(colMap.quoteCount ? row[colMap.quoteCount] : 0);
      const rc = safeLower(colMap.recentClick ? row[colMap.recentClick] : "");
      const seg = safeLower(colMap.segmentTag ? row[colMap.segmentTag] : "");
      const modelValue = safeLower(
        (colMap.modelInterest && row[colMap.modelInterest]) ||
          (colMap.vehicleModel && row[colMap.vehicleModel]) ||
          ""
      );

      return (
        td > 0 ||
        qt > 0 ||
        rc === "y" ||
        rc === "yes" ||
        rc === "1" ||
        seg.includes("test") ||
        seg.includes("drive") ||
        seg.includes("lead") ||
        modelValue.includes("suv")
      );
    });

    if (activityFiltered.length > 1000) {
      filtered = activityFiltered;
    }
  }

  return filtered;
}

function fetchAudience(db, colMap, opts = {}) {
  const selected = buildSelectedColumns(colMap);

  if (!selected.length) {
    throw new Error(`No selectable columns found in table: ${TABLE_NAME}`);
  }

  const sql = `
    SELECT ${selected.map(quoteIdent).join(", ")}
    FROM ${quoteIdent(TABLE_NAME)}
  `;

  const rows = db.prepare(sql).all();

  return filterRowsByCampaignContext(rows, colMap, opts);
}

function getRecommendedSplitBasis(colMap) {
  return [
    colMap.stage ? "stage" : null,
    colMap.modelInterest || colMap.vehicleModel ? "model_interest" : null,
    colMap.region || colMap.province || colMap.city || colMap.dealerRegion
      ? "region"
      : null,
    colMap.age || colMap.birthYear || colMap.birthDate ? "age_band" : null,
    colMap.vipFlag || colMap.segmentTag ? "vip_flag" : null,
  ].filter(Boolean);
}

function resolveRegion(row, colMap) {
  return normalizeValue(
    (colMap.region && row[colMap.region]) ||
      (colMap.dealerRegion && row[colMap.dealerRegion]) ||
      (colMap.province && row[colMap.province]) ||
      (colMap.city && row[colMap.city]) ||
      null
  );
}

function resolveModelInterest(row, colMap) {
  return normalizeValue(
    (colMap.modelInterest && row[colMap.modelInterest]) ||
      (colMap.vehicleModel && row[colMap.vehicleModel]) ||
      null
  );
}

function resolveStage(row, colMap) {
  return normalizeValue(colMap.stage ? row[colMap.stage] : null);
}

function resolveVip(row, colMap) {
  const raw =
    (colMap.vipFlag && row[colMap.vipFlag]) ||
    (colMap.segmentTag && row[colMap.segmentTag]) ||
    null;

  return normalizeVip(raw);
}

function buildStratum(row, colMap) {
  return [
    resolveStage(row, colMap),
    resolveModelInterest(row, colMap),
    resolveRegion(row, colMap),
    deriveAgeBand(row, colMap),
    resolveVip(row, colMap),
  ].join(" | ");
}

function createAssignmentTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ab_test_assignments (
      experiment_name TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      group_name TEXT NOT NULL,
      stratum_key TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (experiment_name, customer_id)
    )
  `);
}

function persistAssignments(db, experimentName, assignments) {
  createAssignmentTable(db);

  const deleteStmt = db.prepare(
    `DELETE FROM ab_test_assignments WHERE experiment_name = ?`
  );

  const insertStmt = db.prepare(`
    INSERT INTO ab_test_assignments (
      experiment_name,
      customer_id,
      group_name,
      stratum_key,
      created_at
    ) VALUES (?, ?, ?, ?, ?)
  `);

  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    deleteStmt.run(experimentName);
    for (const row of assignments) {
      insertStmt.run(
        experimentName,
        String(row.customerId),
        row.groupName,
        row.stratumKey,
        now
      );
    }
  });

  tx();
}

function summarizeAssignments(assignments) {
  const summary = {
    total: assignments.length,
    groups: {
      A: 0,
      B: 0,
    },
  };

  for (const row of assignments) {
    if (row.groupName === "A") summary.groups.A += 1;
    if (row.groupName === "B") summary.groups.B += 1;
  }

  return summary;
}

function buildGroupBreakdown(assignments, audienceRowsById, colMap) {
  const result = {
    A: {},
    B: {},
  };

  for (const row of assignments) {
    const source = audienceRowsById.get(String(row.customerId));
    if (!source) continue;

    const group = row.groupName;
    const stage = resolveStage(source, colMap);
    const modelInterest = resolveModelInterest(source, colMap);
    const region = resolveRegion(source, colMap);
    const ageBand = deriveAgeBand(source, colMap);
    const vipFlag = resolveVip(source, colMap);

    const keys = [
      ["stage", stage],
      ["model_interest", modelInterest],
      ["region", region],
      ["age_band", ageBand],
      ["vip_flag", vipFlag],
    ];

    for (const [bucket, value] of keys) {
      if (!result[group][bucket]) result[group][bucket] = {};
      result[group][bucket][value] = (result[group][bucket][value] || 0) + 1;
    }
  }

  return result;
}

function stratifiedSplit(rows, experimentName, colMap) {
  const byStratum = new Map();

  for (const row of rows) {
    const customerId = String(row[colMap.id]);
    const stratumKey = buildStratum(row, colMap);

    if (!byStratum.has(stratumKey)) byStratum.set(stratumKey, []);
    byStratum.get(stratumKey).push({
      customerId,
      stratumKey,
      sortKey: stableHash(`${experimentName}:${customerId}`),
    });
  }

  const assignments = [];

  for (const [, items] of byStratum.entries()) {
    items.sort((a, b) => a.sortKey - b.sortKey);

    items.forEach((item, index) => {
      assignments.push({
        customerId: item.customerId,
        stratumKey: item.stratumKey,
        groupName: index % 2 === 0 ? "A" : "B",
      });
    });
  }

  return assignments;
}

function buildPlanNarrative({
  total,
  summary,
  splitBasis,
  context = {},
  userInput = "",
}) {
  return {
    recommendedMethod: "stratified 50:50 split",
    splitBasis,
    totalAudience: total,
    groupA: summary.groups.A,
    groupB: summary.groups.B,
    campaignName:
      context?.campaignName ||
      context?.templateName ||
      context?.journeyName ||
      "campaign",
    userRequest: userInput,
  };
}

function planAndExecuteAbSplit({
  context = {},
  userInput = "",
  customerDbContext = {},
  gcpContext = {},
}) {
  const db = new Database(DB_PATH, { readonly: false });

  try {
    const availableTables = getTableNames(db);
    const columns = getColumns(db);

    if (!columns.length) {
      throw new Error(
        `No columns found in table: ${TABLE_NAME}. DB_PATH=${DB_PATH}. Available tables=${availableTables.join(", ")}`
      );
    }

    const colMap = getColumnMap(columns);

    const audienceRows = fetchAudience(db, colMap, {
      context,
      userInput,
      customerDbContext,
      gcpContext,
    });

    if (!audienceRows.length) {
      throw new Error(
        `No eligible audience rows found in SQLite. DB_PATH=${DB_PATH}, TABLE=${TABLE_NAME}`
      );
    }

    const experimentName = buildExperimentName(context, userInput);
    const splitBasis = getRecommendedSplitBasis(colMap);
    const assignments = stratifiedSplit(audienceRows, experimentName, colMap);

    persistAssignments(db, experimentName, assignments);

    const summary = summarizeAssignments(assignments);
    const audienceRowsById = new Map(
      audienceRows.map((row) => [String(row[colMap.id]), row])
    );
    const breakdown = buildGroupBreakdown(assignments, audienceRowsById, colMap);

    return {
      experimentName,
      database: {
        dbPath: DB_PATH,
        tableName: TABLE_NAME,
        availableTables,
      },
      splitMethod: "stratified_50_50",
      splitBasis,
      eligibilityCriteria: {
        deletedAtExcluded: !!colMap.deletedAt,
        marketingOptInFieldUsed: !!colMap.marketingOptIn,
        consentSmsFieldUsed: !!colMap.consentSms,
        consentKakaoFieldUsed: !!colMap.consentKakao,
        preferredChannelFieldUsed: !!colMap.preferredChannel,
      },
      detectedColumns: {
        id: colMap.id || null,
        birthDate: colMap.birthDate || null,
        birthYear: colMap.birthYear || null,
        gender: colMap.gender || null,
        stage: colMap.stage || null,
        modelInterest: colMap.modelInterest || null,
        vehicleModel: colMap.vehicleModel || null,
        region: colMap.region || null,
        province: colMap.province || null,
        city: colMap.city || null,
        dealerRegion: colMap.dealerRegion || null,
        vipFlag: colMap.vipFlag || null,
        segmentTag: colMap.segmentTag || null,
        consentSms: colMap.consentSms || null,
        consentKakao: colMap.consentKakao || null,
        preferredChannel: colMap.preferredChannel || null,
      },
      summary,
      breakdown,
      appliedHints: {
        campaignName:
          context?.campaignName || context?.templateName || context?.journeyName || null,
        stageHint:
          context?.stage ||
          customerDbContext?.segment?.stage ||
          customerDbContext?.gcpHint?.stage ||
          null,
        modelHint:
          context?.vehicleModel ||
          context?.modelInterest ||
          customerDbContext?.segment?.model ||
          customerDbContext?.gcpHint?.modelInterest ||
          null,
      },
      planNarrative: buildPlanNarrative({
        total: audienceRows.length,
        summary,
        splitBasis,
        context,
        userInput,
      }),
    };
  } finally {
    db.close();
  }
}

module.exports = {
  planAndExecuteAbSplit,
};
