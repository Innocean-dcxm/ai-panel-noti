// /home/ec2-user/inno-axon/ai-panel-noti/api/lib/session-store.js
const { createClient } = require("redis");

const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const SESSION_TTL_SECONDS = Number(process.env.SESSION_TTL_SECONDS || 86400);

let redisClient = null;
let connectPromise = null;

function buildSessionKey(sessionId) {
  return `axon:session:${sessionId}`;
}

async function getRedisClient() {
  if (redisClient && redisClient.isOpen) return redisClient;

  if (!redisClient) {
    redisClient = createClient({
      url: REDIS_URL,
    });

    redisClient.on("error", (err) => {
      console.error("[Redis] error:", err?.message || err);
    });
  }

  if (!connectPromise) {
    connectPromise = redisClient.connect().catch((err) => {
      connectPromise = null;
      throw err;
    });
  }

  await connectPromise;
  return redisClient;
}

async function getSession(sessionId) {
  if (!sessionId) return null;

  const client = await getRedisClient();
  const raw = await client.get(buildSessionKey(sessionId));
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error("[Redis] failed to parse session:", err?.message || err);
    return null;
  }
}

async function setSession(sessionId, value) {
  if (!sessionId) return;

  const client = await getRedisClient();
  await client.set(buildSessionKey(sessionId), JSON.stringify(value), {
    EX: SESSION_TTL_SECONDS,
  });
}

async function touchSession(sessionId) {
  if (!sessionId) return;

  const client = await getRedisClient();
  await client.expire(buildSessionKey(sessionId), SESSION_TTL_SECONDS);
}

async function deleteSession(sessionId) {
  if (!sessionId) return;

  const client = await getRedisClient();
  await client.del(buildSessionKey(sessionId));
}

function summarizeMessages(messages = []) {
  const recent = Array.isArray(messages) ? messages.slice(-10) : [];
  return recent.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    text: String(m.text || "").slice(0, 1000),
  }));
}

function buildSessionPayload({
  existingSession = null,
  sessionId,
  context = {},
  userInput = "",
  assistantMessage = "",
  personas = [],
  selectedPersona = null,
  campaignSuggestion = null,
  inferredContext = null,
  actions = [],
}) {
  const prevMessages = Array.isArray(existingSession?.recentMessages)
    ? existingSession.recentMessages
    : [];

  const newMessages = [
    ...prevMessages,
    {
      role: "user",
      text: String(userInput || "").slice(0, 1000),
      ts: new Date().toISOString(),
    },
    {
      role: "assistant",
      text: String(assistantMessage || "").slice(0, 2000),
      ts: new Date().toISOString(),
    },
  ].slice(-12);

  return {
    sessionId,
    updatedAt: new Date().toISOString(),
    context: {
      channel: context?.channel || null,
      language: context?.language || null,
      country: context?.country || context?.market || null,
      timezone: context?.timezone || null,
      product: context?.product || context?.vehicle || context?.model || null,
    },
    recentMessages: summarizeMessages(newMessages),
    personas: Array.isArray(personas) ? personas.slice(0, 3) : [],
    selectedPersona: selectedPersona || null,
    campaignSuggestion: campaignSuggestion || null,
    inferredContext: inferredContext || null,
    latestActions: Array.isArray(actions) ? actions.slice(0, 5) : [],
  };
}

module.exports = {
  getRedisClient,
  getSession,
  setSession,
  touchSession,
  deleteSession,
  buildSessionPayload,
  SESSION_TTL_SECONDS,
};
