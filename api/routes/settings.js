/**
 * Settings CRUD API
 * ----------------------------------------------------------------
 * 마케터가 UI에서 정책 파일을 직접 CRUD할 수 있는 엔드포인트.
 * 8개 정책 카테고리 지원:
 *   - channels, products, regions, seasons,
 *     personaNamePools, intents, campaignThemes, personasLibrary
 *
 * 저장은 atomic write (temp file → rename) + audit log.
 * 저장 후 policy-loader.reload() 자동 호출.
 */

const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const policyLoader = require("../lib/policy-loader");

const router = express.Router();

const POLICY_DIR = path.join(__dirname, "..", "data", "policies");
const AUDIT_LOG = path.join(POLICY_DIR, ".audit.log");

// v1.3: 수정/삭제 패스워드 게이트
const WRITE_PASSWORD = process.env.SETTINGS_WRITE_PASSWORD || "1234";

function requireWritePassword(req, res) {
  const provided =
    req.headers["x-settings-password"] ||
    req.body?.__password ||
    req.query?.password ||
    "";
  if (String(provided) !== String(WRITE_PASSWORD)) {
    res.status(401).json({
      ok: false,
      error: "password_required",
      message: "수정/삭제에는 패스워드가 필요합니다.",
    });
    return false;
  }
  return true;
}

/* -------------------- Category mapping -------------------- */
// URL 경로명 → 파일명 + 배열 필드 매핑
const CATEGORY_MAP = {
  channels: { file: "channels.json", arrayKey: "channels", idField: "id" },
  products: { file: "products.json", arrayKey: "products", idField: "id" },
  regions: { file: "regions.json", arrayKey: "regions", idField: "id" },
  seasons: { file: "seasons.json", arrayKey: "seasons", idField: "id" },
  themes: { file: "campaign-themes.json", arrayKey: "themes", idField: "id" },
  personas: {
    file: "personas-library.json",
    arrayKey: "personas",
    idField: "id",
  },
  "name-pools": {
    file: "persona-name-pools.json",
    objectKey: "pools",
    mode: "object",
  },
  intents: {
    file: "intent-keywords.json",
    objectKey: "intents",
    mode: "object",
  },
  "brand-guidelines": {
    file: "brand-guidelines.json",
    arrayKey: "guidelines",
    idField: "region",
  },
};

/* -------------------- Helpers -------------------- */

function readPolicyFile(filename) {
  const fullPath = path.join(POLICY_DIR, filename);
  if (!fs.existsSync(fullPath)) return null;
  return JSON.parse(fs.readFileSync(fullPath, "utf-8"));
}

function writePolicyFile(filename, data) {
  const fullPath = path.join(POLICY_DIR, filename);
  const tmpPath = fullPath + ".tmp." + Date.now();
  data.updatedAt = new Date().toISOString();
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmpPath, fullPath);
}

function appendAudit(entry) {
  try {
    const line =
      JSON.stringify({
        ts: new Date().toISOString(),
        ...entry,
      }) + "\n";
    fs.appendFileSync(AUDIT_LOG, line, "utf-8");
  } catch (err) {
    console.warn("[settings] audit log write failed:", err.message);
  }
}

function slugifyId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^\w가-힣]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function getCategoryConfig(category) {
  return CATEGORY_MAP[category] || null;
}

function actorFromReq(req) {
  return (
    req.headers["x-actor"] ||
    req.headers["x-forwarded-user"] ||
    req.ip ||
    "unknown"
  );
}

/* -------------------- GET /api/settings/meta -------------------- */

router.get("/meta", (req, res) => {
  res.json({
    ok: true,
    meta: policyLoader.getMetadata(),
    categories: Object.keys(CATEGORY_MAP),
  });
});

/* -------------------- POST /api/settings/reload -------------------- */

router.post("/reload", async (req, res) => {
  try {
    const meta = await policyLoader.reload();
    res.json({ ok: true, meta });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err.message || err) });
  }
});

/* -------------------- POST /execute (chat CRUD 승인 실행) -------------------- */
// 주의: /:category 라우트보다 먼저 정의되었어야 하는데, 파일 순서상 아래에 있어 Express 매칭 생각보다 먼저 매칭되도록
// route path를 명시적으로 사용 (파일 재정렬 대신)
// → mount 예: app.use("/api/settings", router)
router.post("/execute", async (req, res) => {
  const { operation, category, targetId, payload, patch, __password } = req.body || {};

  if (!operation || !category) {
    return res.status(400).json({ ok: false, error: "operation & category required" });
  }

  const cfg = getCategoryConfig(category);
  if (!cfg) return res.status(404).json({ ok: false, error: "unknown category" });

  // 수정/삭제는 패스워드 필수
  if (operation === "update" || operation === "delete") {
    if (String(__password || "") !== String(WRITE_PASSWORD)) {
      return res.status(401).json({
        ok: false,
        error: "password_required",
        message: "수정/삭제에는 패스워드가 필요합니다.",
      });
    }
  }

  const data = readPolicyFile(cfg.file);
  if (!data) return res.status(404).json({ ok: false, error: "policy file missing" });

  try {
    if (operation === "create") {
      const id = slugifyId(payload?.id || payload?.name);
      if (!id) return res.status(400).json({ ok: false, error: "id/name required" });

      if (cfg.mode === "object") {
        if (!data[cfg.objectKey]) data[cfg.objectKey] = {};
        if (data[cfg.objectKey][id]) {
          return res.status(409).json({ ok: false, error: "id already exists" });
        }
        const { id: _drop, ...rest } = payload;
        data[cfg.objectKey][id] = { enabled: true, ...rest };
      } else {
        if (!Array.isArray(data[cfg.arrayKey])) data[cfg.arrayKey] = [];
        if (data[cfg.arrayKey].some((x) => x[cfg.idField] === id)) {
          return res.status(409).json({ ok: false, error: "id already exists" });
        }
        data[cfg.arrayKey].push({
          ...payload,
          [cfg.idField]: id,
          enabled: payload.enabled !== false,
        });
      }
    } else if (operation === "update") {
      const id = targetId;
      if (!id) return res.status(400).json({ ok: false, error: "targetId required" });

      if (cfg.mode === "object") {
        if (!(data[cfg.objectKey] || {})[id]) {
          return res.status(404).json({ ok: false, error: "not found" });
        }
        data[cfg.objectKey][id] = { ...data[cfg.objectKey][id], ...patch };
      } else {
        const arr = data[cfg.arrayKey] || [];
        const idx = arr.findIndex((x) => x[cfg.idField] === id);
        if (idx < 0) return res.status(404).json({ ok: false, error: "not found" });
        arr[idx] = { ...arr[idx], ...patch, [cfg.idField]: id };
      }
    } else if (operation === "delete") {
      const id = targetId;
      if (!id) return res.status(400).json({ ok: false, error: "targetId required" });

      if (cfg.mode === "object") {
        if (!(data[cfg.objectKey] || {})[id]) {
          return res.status(404).json({ ok: false, error: "not found" });
        }
        data[cfg.objectKey][id].enabled = false;
      } else {
        const arr = data[cfg.arrayKey] || [];
        const idx = arr.findIndex((x) => x[cfg.idField] === id);
        if (idx < 0) return res.status(404).json({ ok: false, error: "not found" });
        arr[idx].enabled = false;
      }
    } else {
      return res.status(400).json({ ok: false, error: "unsupported operation" });
    }

    writePolicyFile(cfg.file, data);
    await policyLoader.reload();
    appendAudit({
      action: operation,
      category,
      id: targetId || (payload && (payload.id || payload.name)),
      via: "chat",
      actor: actorFromReq(req),
    });

    res.json({ ok: true, operation, category });
  } catch (err) {
    console.error("[settings execute] error:", err);
    res.status(500).json({ ok: false, error: String(err.message || err) });
  }
});

/* -------------------- GET list -------------------- */

router.get("/:category", (req, res) => {
  const cfg = getCategoryConfig(req.params.category);
  if (!cfg) return res.status(404).json({ ok: false, error: "unknown category" });

  const data = readPolicyFile(cfg.file);
  if (!data) return res.status(404).json({ ok: false, error: "policy file missing" });

  if (cfg.mode === "object") {
    const obj = data[cfg.objectKey] || {};
    const list = Object.entries(obj).map(([id, val]) => ({ id, ...val }));
    return res.json({ ok: true, items: list, version: data.version });
  }

  res.json({
    ok: true,
    items: data[cfg.arrayKey] || [],
    version: data.version,
  });
});

/* -------------------- GET one -------------------- */

router.get("/:category/:id", (req, res) => {
  const cfg = getCategoryConfig(req.params.category);
  if (!cfg) return res.status(404).json({ ok: false, error: "unknown category" });

  const data = readPolicyFile(cfg.file);
  if (!data) return res.status(404).json({ ok: false, error: "policy file missing" });

  if (cfg.mode === "object") {
    const item = (data[cfg.objectKey] || {})[req.params.id];
    if (!item) return res.status(404).json({ ok: false, error: "not found" });
    return res.json({ ok: true, item: { id: req.params.id, ...item } });
  }

  const arr = data[cfg.arrayKey] || [];
  const item = arr.find((x) => x[cfg.idField] === req.params.id);
  if (!item) return res.status(404).json({ ok: false, error: "not found" });
  res.json({ ok: true, item });
});

/* -------------------- POST create -------------------- */

router.post("/:category", async (req, res) => {
  const cfg = getCategoryConfig(req.params.category);
  if (!cfg) return res.status(404).json({ ok: false, error: "unknown category" });

  const body = req.body || {};
  // idField(기본 "id") 값을 우선으로 보고, 없으면 id/name 폴백
  const idFieldName = cfg.idField || "id";
  const rawId = body[idFieldName] || body.id || body.name;
  if (!rawId) {
    return res.status(400).json({ ok: false, error: `${idFieldName} required` });
  }

  const data = readPolicyFile(cfg.file);
  if (!data) return res.status(404).json({ ok: false, error: "policy file missing" });

  // region 같은 코드값은 대소문자 보존(리전 매칭 일관성). 그 외엔 기존 slugify 유지.
  const id = idFieldName === "region"
    ? String(rawId).trim().replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "")
    : slugifyId(rawId);

  if (cfg.mode === "object") {
    if (!data[cfg.objectKey]) data[cfg.objectKey] = {};
    if (data[cfg.objectKey][id]) {
      return res.status(409).json({ ok: false, error: "id already exists" });
    }
    const { id: _drop, ...rest } = body;
    data[cfg.objectKey][id] = { enabled: true, ...rest };
    writePolicyFile(cfg.file, data);
    await policyLoader.reload();
    appendAudit({
      action: "create",
      category: req.params.category,
      id,
      actor: actorFromReq(req),
    });
    return res.json({ ok: true, item: { id, ...data[cfg.objectKey][id] } });
  }

  if (!Array.isArray(data[cfg.arrayKey])) data[cfg.arrayKey] = [];
  if (data[cfg.arrayKey].some((x) => x[cfg.idField] === id)) {
    return res.status(409).json({ ok: false, error: "id already exists" });
  }
  const newItem = { ...body, [cfg.idField]: id, enabled: body.enabled !== false };
  data[cfg.arrayKey].push(newItem);
  writePolicyFile(cfg.file, data);
  await policyLoader.reload();
  appendAudit({
    action: "create",
    category: req.params.category,
    id,
    actor: actorFromReq(req),
  });
  res.json({ ok: true, item: newItem });
});

/* -------------------- PUT update -------------------- */

router.put("/:category/:id", async (req, res) => {
  const cfg = getCategoryConfig(req.params.category);
  if (!cfg) return res.status(404).json({ ok: false, error: "unknown category" });

  // v1.3: 패스워드 게이트
  if (!requireWritePassword(req, res)) return;

  const body = req.body || {};
  delete body.__password;
  const data = readPolicyFile(cfg.file);
  if (!data) return res.status(404).json({ ok: false, error: "policy file missing" });

  const id = req.params.id;

  if (cfg.mode === "object") {
    if (!(data[cfg.objectKey] || {})[id]) {
      return res.status(404).json({ ok: false, error: "not found" });
    }
    const { id: _drop, ...rest } = body;
    data[cfg.objectKey][id] = { ...data[cfg.objectKey][id], ...rest };
    writePolicyFile(cfg.file, data);
    await policyLoader.reload();
    appendAudit({
      action: "update",
      category: req.params.category,
      id,
      actor: actorFromReq(req),
    });
    return res.json({ ok: true, item: { id, ...data[cfg.objectKey][id] } });
  }

  const arr = data[cfg.arrayKey] || [];
  const idx = arr.findIndex((x) => x[cfg.idField] === id);
  if (idx < 0) return res.status(404).json({ ok: false, error: "not found" });
  arr[idx] = { ...arr[idx], ...body, [cfg.idField]: id };
  writePolicyFile(cfg.file, data);
  await policyLoader.reload();
  appendAudit({
    action: "update",
    category: req.params.category,
    id,
    actor: actorFromReq(req),
  });
  res.json({ ok: true, item: arr[idx] });
});

/* -------------------- DELETE (soft: enabled=false) -------------------- */

router.delete("/:category/:id", async (req, res) => {
  const cfg = getCategoryConfig(req.params.category);
  if (!cfg) return res.status(404).json({ ok: false, error: "unknown category" });

  // v1.3: 패스워드 게이트
  if (!requireWritePassword(req, res)) return;

  const hard = String(req.query.hard || "").toLowerCase() === "true";

  const data = readPolicyFile(cfg.file);
  if (!data) return res.status(404).json({ ok: false, error: "policy file missing" });

  const id = req.params.id;

  if (cfg.mode === "object") {
    if (!(data[cfg.objectKey] || {})[id]) {
      return res.status(404).json({ ok: false, error: "not found" });
    }
    if (hard) {
      delete data[cfg.objectKey][id];
    } else {
      data[cfg.objectKey][id].enabled = false;
    }
    writePolicyFile(cfg.file, data);
    await policyLoader.reload();
    appendAudit({
      action: hard ? "hard_delete" : "soft_delete",
      category: req.params.category,
      id,
      actor: actorFromReq(req),
    });
    return res.json({ ok: true, id, hard });
  }

  const arr = data[cfg.arrayKey] || [];
  const idx = arr.findIndex((x) => x[cfg.idField] === id);
  if (idx < 0) return res.status(404).json({ ok: false, error: "not found" });
  if (hard) {
    arr.splice(idx, 1);
  } else {
    arr[idx].enabled = false;
  }
  writePolicyFile(cfg.file, data);
  await policyLoader.reload();
  appendAudit({
    action: hard ? "hard_delete" : "soft_delete",
    category: req.params.category,
    id,
    actor: actorFromReq(req),
  });
  res.json({ ok: true, id, hard });
});

/* -------------------- GET audit log -------------------- */

router.get("/_audit/log", (req, res) => {
  try {
    if (!fs.existsSync(AUDIT_LOG)) return res.json({ ok: true, entries: [] });
    const raw = fs.readFileSync(AUDIT_LOG, "utf-8");
    const lines = raw.trim().split("\n").slice(-100).reverse();
    const entries = lines.map((l) => {
      try {
        return JSON.parse(l);
      } catch (_) {
        return { raw: l };
      }
    });
    res.json({ ok: true, entries });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err.message || err) });
  }
});

module.exports = router;
