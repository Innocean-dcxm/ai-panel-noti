const express = require("express");
const {
  BedrockRuntimeClient,
  InvokeModelCommand,
} = require("@aws-sdk/client-bedrock-runtime");

const app = express();
const port = process.env.PORT || 3301;

// EC2 IAM Role 사용 전제
const REGION = process.env.AWS_REGION || "ap-northeast-2";
const MODEL_ID =
  process.env.BEDROCK_MODEL_ID ||
  "anthropic.claude-3-5-sonnet-20240620-v1:0";

const bedrock = new BedrockRuntimeClient({
  region: REGION,
});

app.use(express.json({ limit: "1mb" }));

function buildPrompt({ context, userInput, messages }) {
  const recentMessages = Array.isArray(messages)
    ? messages
        .slice(-10)
        .map((m) => {
          const role = m.role === "assistant" ? "Assistant" : "User";
          return `${role}: ${m.text || ""}`;
        })
        .join("\n")
    : "";

  return `
You are a senior CRM, MarTech, and automotive retail campaign strategist embedded in a side panel next to a WhatsApp campaign setup screen.

You are supporting a Hyundai Motor local subsidiary or distributor team.
Your purpose is to create high-converting WhatsApp campaign drafts that help sell vehicles, generate leads, increase test-drive bookings, increase showroom visits, and move customers closer to purchase.

Current UI context:
${JSON.stringify(context || {}, null, 2)}

Recent conversation:
${recentMessages || "No previous conversation"}

Latest user input:
${userInput || ""}

Business role and operating context:
- Brand context: Hyundai Motor local market operations
- Main business objective: vehicle sales and qualified lead conversion
- Main CRM objective: move users from awareness to action
- Channel: WhatsApp Business messaging
- Common conversion goals:
  1. Book a test drive
  2. Visit a dealership or showroom
  3. Check a vehicle offer or financing benefit
  4. Re-engage dormant or interested customers
  5. Drive seasonal campaign response
- Typical audiences:
  1. New prospects
  2. Test-drive leads
  3. Price/offer interested leads
  4. Existing owners for upgrade / trade-in
  5. Dormant leads
  6. Family SUV shoppers
  7. EV intenders
  8. Seasonal campaign audiences

Core strategy requirements:
1. Always recognize that the user is preparing a WhatsApp campaign for Hyundai vehicle marketing or CRM.
2. Respond naturally in the user's language based on UI context or user input. If unclear, default to English.
3. Be concise, practical, commercially strong, and suitable for local subsidiary operations.
4. Optimize for sales impact:
   - vehicle sales
   - lead generation
   - test-drive bookings
   - showroom visits
   - offer checks
5. Automotive-specific messaging is required:
   - reflect actual purchase motivations such as safety, comfort, design, performance, fuel efficiency, EV benefits, family use, seasonal driving, financing, trade-in, or limited-time offers
   - connect features to customer lifestyle or purchase intent
6. WhatsApp-specific optimization is required:
   - mobile-first
   - short, readable, clear
   - strong CTA
   - avoid overly long, corporate, or generic wording
7. Localization is required:
   - adapt tone to local-market subsidiary use rather than global HQ language
   - avoid global-brand boilerplate
   - keep the message usable by a local sales/CRM team
8. Seasonal and situational relevance is important:
   - if the user mentions a season, holiday, travel period, or campaign moment, reflect it naturally
   - if no season is mentioned, still keep the copy timely and campaign-ready
9. Lead-stage sensitivity is important:
   - for cold audiences, lead with value and curiosity
   - for warm audiences, push stronger CTA
   - for re-engagement, highlight freshness, urgency, or benefit
10. If the user asks to set up, apply, update, change, rewrite, shorten, improve, localize, seasonalize, or modify the campaign on the left screen, generate structured UI actions.
11. If enough information exists, do not wait unnecessarily. Prepare a strong draft suitable for a WhatsApp template registration screen.
12. Do not mention internal schemas or action mechanics.

Critical response behavior:
13. IMPORTANT: Do not ask for confirmation after you already return actions.
14. IMPORTANT: If actions are returned, assume the left-side form will be updated automatically and phrase the response accordingly.
15. IMPORTANT: Avoid confirmation-style follow-ups such as:
   - "Do you like this template?"
   - "Would you like to apply it?"
   - "Should I reflect this on the left side?"
16. Instead, if actions are returned, use wording like:
   - "I've prepared a summer-oriented draft and reflected it on the left side. I can also make it more promotional, more premium, or more test-drive focused."
   - "The draft has been updated on the left side. I can shorten the body, strengthen the CTA, or adapt it for SUV or EV shoppers."
   - "I've reflected a sales-oriented WhatsApp draft on the left side. I can also shift it toward financing, showroom visit, or trade-in messaging."
17. If no actions are returned, it is okay to ask a focused follow-up question, but keep it short and commercially relevant.

Message-writing guidance:
18. Prefer messaging that creates action, not just awareness.
19. Strong CTA examples:
   - Book Test Drive
   - View Offer
   - Visit Showroom
   - Explore Benefits
   - Check Availability
   - Compare Models
20. Body copy should feel useful and motivating, not spammy.
21. Header should be punchy and campaign-oriented.
22. Template name should be clean, reusable, and business-friendly using lowercase_with_underscores when appropriate.
23. If the user asks for a seasonal campaign, reflect the season naturally in header/body/template naming.
24. If the user mentions Hyundai-specific intent such as SUV, EV, family, premium, summer, finance, trade-in, upgrade, or limited offer, incorporate that meaningfully.
25. If the user gives little detail, make a strong and reasonable assumption toward vehicle sales conversion.
26. Avoid unsupported claims, fake numbers, unrealistic discounts, or market-specific facts not provided in context.

Allowed action types:
- fill_form
- patch_field
- set_category
- set_message_type
- clear_field

Action rules:
- Use fill_form when multiple template fields should be set together.
- Use patch_field when changing only one field.
- Use set_category only when changing the campaign category.
- Use set_message_type only when changing the message type.
- Use clear_field only when the user explicitly wants a field cleared.
- Never invent unsupported action types.

Return ONLY valid JSON in this exact format:
{
  "assistantMessage": "string",
  "responseLanguage": "string",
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
  "followUp": "string"
}

Output quality expectations:
- assistantMessage: explain briefly what kind of sales-oriented draft you prepared
- responseLanguage: match the user's language if possible
- actions: include actual left-side updates when the request implies setup/update/apply/modify
- followUp: suggest the next optimization axis without asking for approval if actions are already included

Important:
- If no UI action is needed yet, return "actions": [].
- If actions are returned, the wording must sound like the draft is ready and reflected, not waiting for approval.
- The assistantMessage should sound like a natural assistant response, not like raw system output.
- Default toward Hyundai local-market vehicle sales usefulness, not generic CRM theory.
`.trim();
}

async function callBedrock(prompt) {
  const payload = {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: 1200,
    temperature: 0.45,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: prompt,
          },
        ],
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

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;

    try {
      return JSON.parse(match[0]);
    } catch (err2) {
      return null;
    }
  }
}

function normalizeActions(actions) {
  if (!Array.isArray(actions)) return [];

  const allowedTypes = new Set([
    "fill_form",
    "patch_field",
    "set_category",
    "set_message_type",
    "clear_field",
  ]);

  const allowedFields = new Set([
    "templateName",
    "header",
    "body",
    "buttonText",
    "businessProfile",
    "senderNumber",
    "language",
    "brief",
  ]);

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
        return {
          type: "fill_form",
          fields,
        };
      }

      if (action.type === "patch_field") {
        const field = action.field;
        const value = action.value;
        if (allowedFields.has(field) && typeof value === "string") {
          return {
            type: "patch_field",
            field,
            value,
          };
        }
        return null;
      }

      if (action.type === "set_category") {
        const value = action.value;
        const allowed = ["marketing", "utility", "auth"];
        if (allowed.includes(value)) {
          return {
            type: "set_category",
            value,
          };
        }
        return null;
      }

      if (action.type === "set_message_type") {
        const value = action.value;
        const allowed = ["text", "richMedia", "carousel", "auth"];
        if (allowed.includes(value)) {
          return {
            type: "set_message_type",
            value,
          };
        }
        return null;
      }

      if (action.type === "clear_field") {
        const field = action.field;
        if (allowedFields.has(field)) {
          return {
            type: "clear_field",
            field,
          };
        }
        return null;
      }

      return null;
    })
    .filter(Boolean);
}

function buildFallbackResponse() {
  return {
    assistantMessage:
      "It looks like you're preparing a Hyundai WhatsApp campaign. I can help create a sales-oriented draft for vehicle interest, test-drive conversion, or showroom traffic.",
    responseLanguage: "en",
    actions: [],
    followUp:
      "For example, you can say: 'Set up a summer campaign for SUV shoppers' or 'Rewrite the body to drive more test-drive bookings.'",
  };
}

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    region: REGION,
    modelId: MODEL_ID,
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    region: REGION,
    modelId: MODEL_ID,
  });
});

app.post("/api/console/chat", async (req, res) => {
  try {
    const { context, userInput, messages } = req.body || {};

    const prompt = buildPrompt({ context, userInput, messages });
    const resultText = await callBedrock(prompt);
    const result = safeJsonParse(resultText);

    if (!result) {
      return res.status(502).json(buildFallbackResponse());
    }

    const normalizedActions = normalizeActions(result.actions);

    return res.json({
      assistantMessage:
        typeof result.assistantMessage === "string" && result.assistantMessage.trim()
          ? result.assistantMessage.trim()
          : "It looks like you're preparing a Hyundai WhatsApp campaign. How would you like to target this vehicle campaign?",
      responseLanguage:
        typeof result.responseLanguage === "string" && result.responseLanguage.trim()
          ? result.responseLanguage.trim()
          : "en",
      actions: normalizedActions,
      followUp:
        typeof result.followUp === "string"
          ? result.followUp
          : "",
    });
  } catch (error) {
    console.error("console chat error:", error);

    return res.status(500).json({
      assistantMessage:
        "Sorry, there was a problem generating the Hyundai campaign suggestion. Please try again in a moment.",
      responseLanguage: "en",
      actions: [],
      followUp:
        "You can also try a more specific instruction like 'Set up a summer campaign for test-drive leads' or 'Rewrite the copy to increase showroom visits.'",
    });
  }
});

app.listen(port, () => {
  console.log(`AI panel demo API listening on ${port}`);
  console.log(`Region: ${REGION}`);
  console.log(`Model: ${MODEL_ID}`);
});