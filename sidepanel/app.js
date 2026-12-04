const { createApp, ref, onMounted, nextTick, computed } = Vue;

createApp({
  setup() {
    const context = ref(null);
    const isLoading = ref(false);
    const userInput = ref("");
    const chatBodyRef = ref(null);
    const messages = ref([]);
    const responseLanguage = ref("en");
    const uiLanguage = ref("en");
    const lastContextLanguage = ref("");
    const sessionId = ref("");
    const personas = ref([]);
    const selectedPersona = ref(null);
    const inferredContext = ref(null);
    const campaignSuggestion = ref(null);
    const isComposing = ref(false);
    const isTyping = ref(false);

    // v1.4: 좌측 폼에서 넘어온 상태 스냅샷 (HOST_CONTEXT 로 수신)
    const formSnapshot = ref(null);
    // v1.4: 마지막으로 인라인 프리뷰를 뾌 페이로드 지문(중복 방지)
    const lastPreviewFingerprint = ref("");

    function toPlainObject(value) {
      try {
        return JSON.parse(JSON.stringify(value));
      } catch (error) {
        console.error("[SidePanel] toPlainObject failed:", error);
        return null;
      }
    }

    function escapeHtml(value) {
      return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function formatMessageHtml(text) {
      const escaped = escapeHtml(text);

      const withLinks = escaped.replace(
        /(https?:\/\/[^\s<]+)/g,
        '<a href="$1" target="_blank" rel="noopener noreferrer" class="message-link">$1</a>'
      );

      return withLinks.replace(/\n/g, "<br>");
    }

    function scrollToBottom() {
      nextTick(() => {
        const el = chatBodyRef.value;
        if (el) {
          el.scrollTop = el.scrollHeight;
        }
      });
    }

    function addAssistantMessage(text) {
      if (!text) return;
      messages.value.push({
        role: "assistant",
        text,
      });
      scrollToBottom();
    }

    function addUserMessage(text) {
      if (!text) return;
      messages.value.push({
        role: "user",
        text,
      });
      scrollToBottom();
    }

    // v1.3: settings 작업 미리보기 카드 추가
    function addSettingsPreviewCard(action) {
      messages.value.push({
        role: "assistant",
        type: "settings_preview",
        action: JSON.parse(JSON.stringify(action)),
        status: "pending",
        password: "",
      });
      scrollToBottom();
    }

    async function executeSettingsOperation(msg) {
      const action = msg.action;
      if (!action) return;

      if (action.requiresPassword && (!msg.password || String(msg.password).length < 1)) {
        msg.errorMsg = "패스워드를 입력해주세요.";
        return;
      }

      msg.status = "executing";
      msg.errorMsg = "";

      try {
        const body = {
          operation: action.operation,
          category: action.category,
          targetId: action.targetId || undefined,
          payload: action.payload || undefined,
          patch: action.patch || undefined,
        };
        if (action.requiresPassword) body.__password = msg.password;

        const res = await fetch("/api/settings/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          throw new Error(data.message || data.error || ("HTTP " + res.status));
        }
        msg.status = "success";
        await addAssistantMessageTyping(
          "✅ 완료되었습니다. 정책 파일이 업데이트되었고 다음 채팅부터 반영됩니다."
        );
      } catch (err) {
        msg.status = "failed";
        msg.errorMsg = String(err.message || err);
      }
    }

    function cancelSettingsOperation(msg) {
      msg.status = "cancelled";
    }

    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function waitForPaint() {
      return new Promise((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(resolve);
        });
      });
    }

    function getChunkSize(text, index) {
      const ch = text[index];
      if (!ch) return 1;
      if (ch === "\n") return 1;

      const isKoreanText = responseLanguage.value === "ko" || /[가-힣]/.test(text);

      if (isKoreanText) return 1;

      if (index + 4 <= text.length) return 3;
      if (index + 3 <= text.length) return 2;
      return 1;
    }

    function getTypingDelay(chunk) {
      if (!chunk) return 24;
      if (/\n$/.test(chunk)) return 90;
      if (/[.!?]$/.test(chunk)) return 110;
      if (/[,:;)]$/.test(chunk)) return 70;
      return /[가-힣]/.test(chunk) ? 32 : 22;
    }

    async function addAssistantMessageTyping(text) {
      if (!text) return;

      isTyping.value = true;

      const message = {
        role: "assistant",
        text: "",
      };

      messages.value.push(message);
      await nextTick();
      scrollToBottom();
      await waitForPaint();

      let i = 0;
      while (i < text.length) {
        const size = getChunkSize(text, i);
        const chunk = text.slice(i, i + size);

        message.text += chunk;
        i += size;

        await nextTick();
        scrollToBottom();
        await waitForPaint();
        await sleep(getTypingDelay(chunk));
      }

      isTyping.value = false;
    }

    function detectUiLanguage(ctx) {
      const lang = (ctx?.language || "").toLowerCase();
      if (lang.startsWith("ko")) return "ko";
      return "en";
    }

    const uiText = computed(() => {
      if (uiLanguage.value === "ko") {
        return {
          kicker: "CRM AI",
          title: "AI 캠페인 어시스턴트",
          assistantName: "안나",
          placeholder: "메시지를 입력하세요",
          send: "전송",
          sending: "...",
          loading: "답변을 준비하고 있어요...",
          languageChanged: "좋아요. 콘솔 언어를 한국어로 맞췄습니다. 이후 응답도 한국어로 이어갈게요.",
          applied: "좋습니다. 좌측 화면에 반영했습니다.",
          failed: "좌측 화면 반영에 실패했습니다. 다시 시도해 주세요.",
          disclaimer: "AI 캠페인 어시스턴트는 실수를 할 수 있습니다. 적용 전 반드시 확인하세요.",
          previewCaption: "메시지가 완성되었어요. 미리보기를 확인해 주세요.",
          reset: "초기화",
        };
      }

      return {
        kicker: "CRM AI",
        title: "AI Campaign Assistant",
        assistantName: "Anna",
        placeholder: "Type a message",
        send: "Send",
        sending: "...",
        loading: "Thinking through the Answers...",
        languageChanged: "Great. I switched the console to English and will continue in English.",
        applied: "Done. I updated the left-side setup.",
        failed: "I couldn't update the left-side setup.",
        disclaimer: "The AI Campaign Assistant can make mistakes. Always verify before applying.",
        previewCaption: "Your message is ready. Please review the preview.",
        reset: "Reset",
      };
    });

    // v1.4: 좌측 폼 스냅샷 기반 프리뷰 데이터 (기획안 중복 프리뷰)
    const previewData = computed(() => {
      const f = formSnapshot.value || {};
      const brand = f.businessProfile || "Hyundai";
      const title = f.templateName || "";
      const bodyRaw = f.previewBody || f.body || "";
      const body = String(bodyRaw)
        .replaceAll("{{customer_name}}", "Customer_name")
        .replaceAll("{{brand_name}}", "brand_name");
      const footer = f.footerEnabled ? f.footer || "" : "";
      const buttonText = f.buttonEnabled ? f.buttonText || "" : "";
      const media = f.headerEnabled ? f.headerMediaValue || "" : "";
      const hasAny = Boolean(title || body || footer || buttonText || media);
      return {
        brand: brand.replace(/-Default$/, ""),
        title,
        body,
        footer,
        buttonText,
        media,
        hasAny,
      };
    });

    // v1.4: 메시지 완성 여부 판단 — 바디(본문)와 최소 1개 이상의 구성요소(제목/버튼/미디어)가 있으면 완성
    // forceMedia: 브랜드 이미지 선택 시 미디어만 있어도 프리뷰 노출
    function isMessageComplete(p, opts = {}) {
      if (!p) return false;
      if (opts.forceMedia && (p.media || "").trim()) return true;
      const hasBody = Boolean((p.body || "").trim());
      const hasExtra = Boolean((p.title || "").trim() || (p.buttonText || "").trim() || (p.media || "").trim());
      return hasBody && hasExtra;
    }

    function previewFingerprint(p) {
      if (!p) return "";
      return [p.brand, p.title, p.body, p.footer, p.buttonText, p.media].join("|");
    }

    // v1.4: 완성된 메시지 프리뷰를 챗 바디에 인라인 카드로 추가
    // v1.4: 패널 초기화 — 대화/상태 리셋 후 웰캴 재표시
    function resetPanel() {
      if (isTyping.value) return;
      messages.value = [];
      personas.value = [];
      selectedPersona.value = null;
      inferredContext.value = null;
      campaignSuggestion.value = null;
      lastPreviewFingerprint.value = "";
      userInput.value = "";
      isLoading.value = false;
      // 리셋 시에도 좌측 콘솔 작업을 센싱해 맞춤 인사 + 카드 노출
      const sense = senseHostContext();
      addAssistantMessage(buildSensedGreeting(sense));
      nextTick(() => pushSensedCards(sense));
    }

    // 추천 캐페인 테마를 먼저, AI Copywriter 생성은 선택사항으로 배치한 초기 카드
    function pushInitialFlowCards() {
      const ko = uiLanguage.value === "ko";
      const cards = [
        {
          id: "reco_theme",
          icon: "\ud83c\udfaf",
          title: ko ? "\ucd94\ucc9c \uce90\ud398\uc778 \ud14c\ub9c8" : "Recommended campaign theme",
          desc: ko ? "\uc2dc\uc98c\u00b7\ucc44\ub110 \uae30\ubc18 \ubc14\ub85c \ucd94\ucc9c" : "Season & channel based",
          prompt: ko ? "\uc9c0\uae08 \uc2dc\uc98c\uc5d0 \ub9de\ub294 \uce90\ud398\uc778 \ucd94\ucc9c\ud574\uc918" : "Recommend a seasonal campaign",
        },
        {
          id: "brand_search",
          icon: "\ud83d\uddbc\ufe0f",
          title: ko ? "\ube0c\ub79c\ub4dc\ud648 \uc774\ubbf8\uc9c0 \uac80\uc0c9" : "Search brand images",
          desc: ko ? "\uc800\uc7a5\ub41c \ud604\ub300\ucc28 \ube44\uc8fc\uc5bc" : "Saved Hyundai visuals",
          prompt: ko ? "\ube0c\ub79c\ub4dc\ud648 \uc774\ubbf8\uc9c0 \ucc3e\uc544\uc918" : "Search brand images",
        },
        {
          id: "gen_personas",
          icon: "\ud83d\udc65",
          title: ko ? "AI Copywriter \ud1a4 3\uac1c \uc0dd\uc131 (\uc120\ud0dd)" : "Generate 3 AI Copywriter tones (optional)",
          desc: ko ? "\uce90\ud398\uc778 \ud1a4\uc744 \uc815\ud560 AI Copywriter" : "AI Copywriter voices for the campaign",
          prompt: ko ? "\uce90\ud398\uc778 \uba54\uc2dc\uc9c0 \ud1a4\uc744 \uc815\ud560 AI Copywriter 3\uac1c \ub9cc\ub4e4\uc5b4\uc918" : "Generate 3 AI Copywriter tones for the campaign",
        },
      ];
      messages.value.push({
        role: "assistant",
        type: "flow_cards",
        cards: JSON.parse(JSON.stringify(cards)),
      });
    }

    // 패널이 열릴 때 좌측 콘솔에서 하던 작업을 센싱
    // formSnapshot(작성 중인 템플릿) + context(제품/채널)을 종합해 추론
    function senseHostContext() {
      const f = formSnapshot.value || {};
      const c = context.value || {};
      const product =
        c.product || c.productName || f.product || f.productName || "";
      // 좌측은 WhatsApp 템플릿 화면 — channel 미전송 시 WhatsApp으로 간주
      const channelRaw = c.channel || f.channel || "whatsapp";
      const channelLabel =
        String(channelRaw).toLowerCase() === "rcs" ? "RCS"
          : String(channelRaw).toLowerCase().includes("whats") ? "WhatsApp"
          : (channelRaw || "WhatsApp");
      const templateName = f.templateName || "";
      const body = String(f.previewBody || f.body || "").trim();
      const brief = String(f.brief || c.brief || "").trim();
      // category/messageType 을 사람이 읽기 좋게
      const catRaw = String(f.category || c.category || "").toLowerCase();
      const mtRaw = String(f.messageType || c.messageType || "").toLowerCase();
      const ko = uiLanguage.value === "ko";
      const purpose =
        catRaw.includes("market") || mtRaw.includes("market") ? (ko ? "마케팅" : "Marketing")
          : catRaw.includes("util") || mtRaw.includes("util") ? (ko ? "유틸리티" : "Utility")
          : catRaw.includes("auth") || mtRaw.includes("auth") ? (ko ? "인증" : "Authentication")
          : "";
      const hasDraft = Boolean(templateName || body);
      return { product, channelLabel, templateName, body, brief, purpose, hasDraft };
    }

    // 센싱 결과 기반 맞춤 인사말
    function buildSensedGreeting(sense) {
      const ko = uiLanguage.value === "ko";
      // 채널은 항상 표시(WhatsApp), 제품·목적 있으면 붙임
      const bits = [sense.channelLabel, sense.purpose, sense.product].filter(Boolean);
      const parts = bits.join(" · ");
      if (sense.hasDraft) {
        const tn = sense.templateName ? (ko ? ` (템플릿: ${sense.templateName})` : ` (template: ${sense.templateName})`) : "";
        if (ko) {
          return (
            `좌측에서 ${parts || "WhatsApp"} 메시지를 작성 중이시네요${tn}.` +
            "\n이어서 문구를 다듬거나, AI Copywriter 톤으로 바꾸거나, 브랜드 이미지를 추가해드릴까요?"
          );
        }
        return (
          `I see you're drafting a ${parts || "WhatsApp"} message on the left${tn}.` +
          "\nWant me to refine the copy, switch tone with an AI Copywriter, or add a brand image?"
        );
      }
      // 드래프트는 없지만 WhatsApp 화면이므로 채널 인지한 안내
      if (ko) {
        return (
          `좌측 ${parts || "WhatsApp"} 템플릿 화면을 보고 있어요.` +
          (sense.product ? "" : " 어떤 차종·타겟 캐페인인지 알려주시거나,") +
          "\n아래 카드로 바로 시작하세요."
        );
      }
      return (
        `I can see your ${parts || "WhatsApp"} template on the left.` +
        (sense.product ? "" : " Tell me the vehicle/target, or") +
        "\nstart right away with the cards below."
      );
    }

    // 센싱 결과에 맞는 카드 노출: 드래프트가 있으면 "이어서" 카드, 없으면 기본 카드
    function pushSensedCards(sense) {
      const ko = uiLanguage.value === "ko";
      if (!sense.hasDraft) { pushInitialFlowCards(); return; }
      const cards = [
        {
          id: "refine_copy",
          icon: "\u270d\ufe0f",
          title: ko ? "작성 중인 메시지 다듬기" : "Refine current message",
          desc: ko ? "좌측 템플릿을 개선·보강" : "Improve the left draft",
          prompt: ko ? "좌측에 작성 중인 메시지를 더 자연스럽게 다듬어서 반영해줘" : "Refine the message I'm drafting on the left and apply it",
        },
        {
          id: "gen_personas",
          icon: "\ud83d\udc65",
          title: ko ? "AI Copywriter 톤으로 바꾸기 (선택)" : "Switch tone with AI Copywriter (optional)",
          desc: ko ? "다른 문체로 재작성" : "Rewrite in another voice",
          prompt: ko ? "캐페인 메시지 톤을 정할 AI Copywriter 3개 만들어줘" : "Generate 3 AI Copywriter tones for the campaign",
        },
        {
          id: "brand_search",
          icon: "\ud83d\uddbc\ufe0f",
          title: ko ? "브랜드홈 이미지 추가" : "Add brand image",
          desc: ko ? "저장된 현대차 비주얼" : "Saved Hyundai visuals",
          prompt: ko ? "브랜드홈 이미지 찾아줘" : "Search brand images",
        },
      ];
      messages.value.push({
        role: "assistant",
        type: "flow_cards",
        cards: JSON.parse(JSON.stringify(cards)),
      });
    }

    function maybeAppendInlinePreview(opts = {}) {
      const p = previewData.value;
      if (!isMessageComplete(p, opts)) return;
      const fp = previewFingerprint(p);
      if (fp === lastPreviewFingerprint.value) return; // 동일 내용 중복 방지
      lastPreviewFingerprint.value = fp;

      // 기존에 마지막이 preview 카드면 교체, 아니면 추가
      const snapshot = JSON.parse(JSON.stringify(p));
      const last = messages.value[messages.value.length - 1];
      if (last && last.type === "message_preview") {
        last.preview = snapshot;
        last.caption = uiText.value.previewCaption;
      } else {
        messages.value.push({
          role: "assistant",
          type: "message_preview",
          caption: uiText.value.previewCaption,
          preview: snapshot,
        });
      }
      scrollToBottom();
    }

    function buildInitialMessage(ctx) {
      const lang = detectUiLanguage(ctx);
      responseLanguage.value = lang;
      uiLanguage.value = lang;

      if (lang === "ko") {
        return (
          "안녕하세요! 오늘 어떤 캠페인을 준비 중이신가요?\n" +
          "추천 캠페인 테마부터 메시지 작성까지, 아래 카드로 바로 시작하세요.\n" +
          "어떤 상품이나 타겟을 생각하고 계신가요?"
        );
      }

      return (
        "Hello! What campaign are you preparing today?\n" +
        "Start right away with the cards below — from recommended themes to copy.\n" +
        "What product or target audience do you have in mind?"
      );
    }

    function buildConsoleStatePayload() {
      return toPlainObject({
        sessionId: sessionId.value || "",
        personas: personas.value || [],
        selectedPersona: selectedPersona.value || null,
        inferredContext: inferredContext.value || null,
        campaignSuggestion: campaignSuggestion.value || null,
      });
    }

    function notifyConsoleState() {
      const payload = buildConsoleStatePayload();
      if (!payload) {
        console.error("[SidePanel] HOST_CONSOLE_STATE payload is invalid");
        return;
      }

      console.log("[SidePanel] send HOST_CONSOLE_STATE:", payload);

      window.parent.postMessage(
        {
          type: "HOST_CONSOLE_STATE",
          payload,
        },
        "*"
      );
    }

    function notifySession() {
      if (!sessionId.value) return;

      console.log("[SidePanel] send HOST_SESSION:", sessionId.value);

      window.parent.postMessage(
        {
          type: "HOST_SESSION",
          payload: { sessionId: sessionId.value },
        },
        "*"
      );
    }

    function sendActionsToHost(actions) {
      if (!Array.isArray(actions) || !actions.length) return;

      // v1.3: settings_operation 액션은 인라인 미리보기 카드로 처리
      const settingsActions = actions.filter((a) => a && a.type === "settings_operation");
      const hostActions = actions.filter((a) => a && a.type !== "settings_operation");

      settingsActions.forEach((a) => addSettingsPreviewCard(a));

      if (!hostActions.length) return;

      const plainActions = toPlainObject(hostActions);
      if (!plainActions) {
        console.error("[SidePanel] HOST_ACTIONS payload is invalid");
        return;
      }

      console.log("[SidePanel] send HOST_ACTIONS:", plainActions);

      window.parent.postMessage(
        {
          type: "HOST_ACTIONS",
          payload: { actions: plainActions },
        },
        "*"
      );
    }

    function mergeIncomingContext(payload) {
      const safePayload = toPlainObject(payload) || {};

      const nextContext = {
        ...(context.value || {}),
        ...safePayload,
      };

      if (safePayload?.sessionId) {
        sessionId.value = safePayload.sessionId;
      }

      if (Array.isArray(safePayload?.personas)) {
        personas.value = safePayload.personas;
      }

      if (safePayload?.selectedPersona) {
        selectedPersona.value = safePayload.selectedPersona;
      }

      if (safePayload?.inferredContext) {
        inferredContext.value = safePayload.inferredContext;
      }

      if (safePayload?.campaignSuggestion) {
        campaignSuggestion.value = safePayload.campaignSuggestion;
      }

      // v1.4: 좌측 폼 스냅샷 보관 (프리뷰 렌더용)
      if (safePayload && (safePayload.body !== undefined || safePayload.templateName !== undefined || safePayload.form)) {
        formSnapshot.value = safePayload.form ? { ...safePayload.form } : { ...safePayload };
      }

      context.value = nextContext;
    }

    async function callConsoleApi(text) {
      isLoading.value = true;

      try {
        const requestBody = toPlainObject({
          sessionId: sessionId.value || undefined,
          context: {
            ...(context.value || {}),
            sessionId: sessionId.value || undefined,
            personas: personas.value || [],
            selectedPersona: selectedPersona.value || null,
            inferredContext: inferredContext.value || null,
            campaignSuggestion: campaignSuggestion.value || null,
          },
          userInput: text,
          messages: messages.value,
        });

        if (!requestBody) {
          throw new Error("Failed to build request body");
        }

        console.log("[SidePanel] POST /api/console/chat:", requestBody);

        const res = await fetch("/api/console/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();

        console.log("[SidePanel] API response:", data);

        if (data.sessionId && typeof data.sessionId === "string") {
          sessionId.value = data.sessionId;
          notifySession();
        }

        if (data.responseLanguage && typeof data.responseLanguage === "string") {
          responseLanguage.value = data.responseLanguage;
        }

        if (Array.isArray(data.personas)) {
          personas.value = data.personas;
        }

        if (data.selectedPersona) {
          selectedPersona.value = data.selectedPersona;
        }

        if (data.inferredContext) {
          inferredContext.value = data.inferredContext;
        }

        if (data.campaignSuggestion) {
          campaignSuggestion.value = data.campaignSuggestion;
        }

        notifyConsoleState();

        isLoading.value = false;

        if (data.assistantMessage) {
          await addAssistantMessageTyping(data.assistantMessage);
        }

        if (Array.isArray(data.actions) && data.actions.length) {
          sendActionsToHost(data.actions);
        }

        if (data.followUp) {
          await addAssistantMessageTyping(data.followUp);
        }

        // v1.4: 페르소나 생성 결과 — 선택 가능한 카드 섹션
        if (Array.isArray(data.personas) && data.personas.length) {
          messages.value.push({
            role: "assistant",
            type: "persona_cards",
            personas: JSON.parse(JSON.stringify(data.personas)),
          });
          scrollToBottom();
        }

        // v1.4: 카드 섹션형 제안 (클릭 가능)
        if (Array.isArray(data.cards) && data.cards.length) {
          messages.value.push({
            role: "assistant",
            type: "flow_cards",
            cards: JSON.parse(JSON.stringify(data.cards)),
          });
          scrollToBottom();
        }

        // v1.4: 브랜드홈 추천 태그/키워드 칩 (STAGE 1 — 검색 전 제안)
        if (Array.isArray(data.brandChips) && data.brandChips.length) {
          messages.value.push({
            role: "assistant",
            type: "brand_chips",
            chips: JSON.parse(JSON.stringify(data.brandChips)),
          });
          scrollToBottom();
        }

        // v1.4: 브랜드홈 검색 결과 (STAGE 2 — 이미지 그리드)
        if (Array.isArray(data.brandAssets) && data.brandAssets.length) {
          messages.value.push({
            role: "assistant",
            type: "brand_assets",
            assets: JSON.parse(JSON.stringify(data.brandAssets)),
          });
          scrollToBottom();
        }
      } catch (error) {
        console.error("[SidePanel] console api error:", error);

        if (uiLanguage.value === "ko") {
          addAssistantMessage("캠페인 제안 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
        } else {
          addAssistantMessage("Sorry, there was a problem generating the campaign suggestion. Please try again.");
        }
      } finally {
        isLoading.value = false;
      }
    }

    async function sendMessage(inputText = null) {
      const text = (inputText ?? userInput.value).trim();
      if (!text || isLoading.value || isTyping.value) return;

      addUserMessage(text);

      userInput.value = "";
      await nextTick();

      const textarea = document.querySelector(".chat-input");
      if (textarea) {
        textarea.value = "";
      }

      await callConsoleApi(text);
    }

    // v1.4: 제안 카드 클릭 → 해당 프롬프트를 메시지로 전송
    function onCardClick(card) {
      if (!card || isLoading.value || isTyping.value) return;
      const prompt = card.prompt || card.title || "";
      if (!prompt) return;
      sendMessage(prompt);
    }

    // v1.4: 브랜드 이미지 클릭 → 좌측 폼의 미디어 필드에 반영 (HOST_ACTIONS fill_form)
    // v1.4: 페르소나 카드 클릭 → 해당 페르소나로 문구 작성 요청
    function onPersonaClick(persona, idx) {
      if (!persona || isLoading.value || isTyping.value) return;
      selectedPersona.value = persona;
      const n = idx + 1;
      sendMessage(
        uiLanguage.value === "ko"
          ? `${n}번 AI Copywriter 톤으로 메시지 문구 작성해서 좌측에 반영해줘`
          : `Write a message with AI Copywriter ${n} and apply it to the left form`
      );
    }

    // v1.4: 추천 태그 칩 클릭 → 해당 키워드로 검색(STAGE 2) 전송
    function onChipClick(chip) {
      if (!chip || isLoading.value || isTyping.value) return;
      const q = chip.query || chip.label || "";
      if (!q) return;
      sendMessage(
        uiLanguage.value === "ko" ? `${q} 브랜드홈 이미지 찾아줘` : `Search brand images for ${q}`
      );
    }

    // v1.4: 언어별 브랜드 에셋 표시 (영어면 titleEn / 영문 슬로건)
    function assetTitle(asset) {
      if (!asset) return "";
      return uiLanguage.value === "ko"
        ? (asset.title || asset.titleEn || "")
        : (asset.titleEn || asset.title || "");
    }

    function assetSlogan(slogan) {
      if (!slogan) return "";
      return uiLanguage.value === "ko"
        ? (slogan.textKo || slogan.text || "")
        : (slogan.text || slogan.textKo || "");
    }

    function onBrandAssetClick(asset) {
      if (!asset || !asset.url) return;
      // 절대 URL로 변환 (프리뷰/메시지 공통 사용)
      const absUrl = /^https?:\/\//.test(asset.url)
        ? asset.url
        : (window.location.origin + asset.url);
      // header 필드로 반영 (headerEnabled 자동 true) + headerType
      sendActionsToHost([
        {
          type: "fill_form",
          fields: {
            headerType: "image",
            header: absUrl,
          },
        },
      ]);
      addAssistantMessage(
        uiLanguage.value === "ko"
          ? `“${asset.title}” 이미지를 좌측 미디어에 반영했습니다.`
          : `Applied “${asset.titleEn || asset.title}” image to the left media field.`
      );
      // v1.4: 이미지 단독으로도 프리뷰 카드 즐시 노출 (본문 없어도)
      if (!formSnapshot.value) formSnapshot.value = {};
      formSnapshot.value = {
        ...formSnapshot.value,
        headerEnabled: true,
        headerMediaValue: absUrl,
      };
      nextTick(() => maybeAppendInlinePreview({ forceMedia: true }));
    }

    function handleCompositionStart() {
      isComposing.value = true;
    }

    function handleCompositionEnd() {
      isComposing.value = false;
    }

    function handleKeydown(event) {
      if (event.isComposing || isComposing.value || event.keyCode === 229) {
        return;
      }

      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
      }
    }

    function notifyReady() {
      console.log("[SidePanel] send CONSOLE_READY");

      window.parent.postMessage(
        {
          type: "CONSOLE_READY",
        },
        "*"
      );
    }

    onMounted(() => {
      window.addEventListener("message", (event) => {
        const data = event.data || {};

        if (data.type === "HOST_CONTEXT") {
          console.log("[SidePanel] HOST_CONTEXT received:", data.payload);

          mergeIncomingContext(data.payload);

          const nextLang = detectUiLanguage(data.payload);
          const prevLang = lastContextLanguage.value;

          uiLanguage.value = nextLang;
          responseLanguage.value = nextLang;
          lastContextLanguage.value = nextLang;

          if (!messages.value.length) {
            // 패널이 처음 열릴 때 좌측 콘솔 작업을 센싱해 맞춤 인사 + 카드 노출
            const sense = senseHostContext();
            addAssistantMessage(buildSensedGreeting(sense));
            nextTick(() => pushSensedCards(sense));
            return;
          }

          if (prevLang && prevLang !== nextLang) {
            addAssistantMessage(uiText.value.languageChanged);
          }
        }

        if (data.type === "HOST_ACTION_RESULT") {
          console.log("[SidePanel] HOST_ACTION_RESULT received:", data.payload);

          const ok = data.payload?.ok;
          const message = data.payload?.message;

          if (ok) {
            addAssistantMessage(
              message || uiText.value.applied
            );
            // v1.4: 좌측 폼 반영이 완료되면 메시지 완성 시 인라인 프리뷰 노출
            nextTick(() => maybeAppendInlinePreview());
          } else {
            addAssistantMessage(
              message || uiText.value.failed
            );
          }
        }
      });

      notifyReady();

      // 폴백: 호스트(좌측 콘솔)에서 HOST_CONTEXT가 오지 않는 독립 실행 등의 경우
      // 잠시 후에도 메시지가 없으면 기본 인사 + 카드를 띄운다.
      setTimeout(() => {
        if (!messages.value.length) {
          const sense = senseHostContext();
          addAssistantMessage(buildSensedGreeting(sense));
          nextTick(() => pushSensedCards(sense));
        }
      }, 800);
    });

    return {
      isLoading,
      isTyping,
      userInput,
      messages,
      chatBodyRef,
      responseLanguage,
      uiText,
      sendMessage,
      handleKeydown,
      handleCompositionStart,
      handleCompositionEnd,
      formatMessageHtml,
      executeSettingsOperation,
      cancelSettingsOperation,
      onCardClick,
      onBrandAssetClick,
      onChipClick,
      onPersonaClick,
      assetTitle,
      assetSlogan,
      resetPanel,
    };
  },

  template: `
    <div class="console-shell">
      <div class="console-wrap">
        <header class="console-header console-header--v14">
          <div class="assistant-id">
            <div class="assistant-avatar" aria-hidden="true">
              <img src="./anna-avatar.png" alt="" />
            </div>
            <div class="assistant-meta">
              <div class="console-kicker">{{ uiText.kicker }}</div>
              <h1 class="console-title">{{ uiText.title }}</h1>
            </div>
          </div>
          <button
            class="reset-btn"
            @click="resetPanel"
            :disabled="isTyping"
            :title="uiText.reset"
          >↻ {{ uiText.reset }}</button>
        </header>

        <section class="console-panel">
          <div class="chat-body" ref="chatBodyRef">
            <div
              v-for="(message, idx) in messages"
              :key="idx"
              class="message-row"
              :class="message.role"
            >
              <!-- v1.3: settings 미리보기 카드 -->
              <div
                v-if="message.role === 'assistant' && message.type === 'settings_preview'"
                class="settings-preview-card"
                :class="'status-' + (message.status || 'pending')"
              >
                <div class="sp-header">
                  <span class="sp-badge">{{ ({ create: '➕ 추가', update: '✏️ 수정', delete: '🗑️ 삭제', read: '👁️ 조회' })[message.action.operation] || message.action.operation }}</span>
                  <span class="sp-category">{{ message.action.category }}</span>
                  <span class="sp-lock" v-if="message.action.requiresPassword">🔒</span>
                </div>
                <div class="sp-summary">{{ message.action.summary }}</div>
                <details class="sp-details">
                  <summary>데이터 미리보기</summary>
                  <pre>{{ JSON.stringify(message.action.payload || message.action.patch || { targetId: message.action.targetId }, null, 2) }}</pre>
                </details>

                <div class="sp-password" v-if="message.action.requiresPassword && message.status === 'pending'">
                  <label>패스워드</label>
                  <input type="password" v-model="message.password" placeholder="변경 패스워드 입력" />
                </div>

                <div class="sp-error" v-if="message.errorMsg">⚠️ {{ message.errorMsg }}</div>

                <div class="sp-actions" v-if="message.status === 'pending'">
                  <button class="btn-cancel" @click="cancelSettingsOperation(message)">취소</button>
                  <button class="btn-confirm" @click="executeSettingsOperation(message)">승인</button>
                </div>
                <div class="sp-status" v-else-if="message.status === 'executing'">⏳ 실행 중...</div>
                <div class="sp-status success" v-else-if="message.status === 'success'">✅ 완료</div>
                <div class="sp-status failed" v-else-if="message.status === 'failed'">❌ 실패</div>
                <div class="sp-status" v-else-if="message.status === 'cancelled'">🚫 취소됨</div>
              </div>

              <!-- v1.4: 페르소나 선택 카드 섹션 -->
              <div
                v-else-if="message.role === 'assistant' && message.type === 'persona_cards'"
                class="persona-cards"
              >
                <button
                  v-for="(persona, pi) in message.personas"
                  :key="pi"
                  class="persona-card"
                  @click="onPersonaClick(persona, pi)"
                  :disabled="isLoading || isTyping"
                >
                  <span class="persona-card__avatar">{{ (persona.displayName || persona.name || '?').charAt(0) }}</span>
                  <span class="persona-card__body">
                    <span class="persona-card__name">{{ persona.displayName || persona.name }}</span>
                    <span class="persona-card__label" v-if="persona.label">{{ persona.label }}</span>
                    <span class="persona-card__summary" v-if="persona.shortSummary">{{ persona.shortSummary }}</span>
                  </span>
                  <span class="persona-card__arrow">›</span>
                </button>
              </div>

              <!-- v1.4: 플로우 제안 카드 섹션 (클릭 가능) -->
              <div
                v-else-if="message.role === 'assistant' && message.type === 'flow_cards'"
                class="flow-cards"
              >
                <button
                  v-for="(card, ci) in message.cards"
                  :key="ci"
                  class="flow-card"
                  @click="onCardClick(card)"
                  :disabled="isLoading || isTyping"
                >
                  <span class="flow-card__icon">{{ card.icon }}</span>
                  <span class="flow-card__body">
                    <span class="flow-card__title">{{ card.title }}</span>
                    <span class="flow-card__desc" v-if="card.desc">{{ card.desc }}</span>
                  </span>
                  <span class="flow-card__arrow">›</span>
                </button>
              </div>

              <!-- v1.4: 브랜드홈 추천 태그/키워드 칩 (STAGE 1) -->
              <div
                v-else-if="message.role === 'assistant' && message.type === 'brand_chips'"
                class="brand-chips"
              >
                <button
                  v-for="(chip, ci) in message.chips"
                  :key="ci"
                  class="brand-chip"
                  :class="'chip-' + (chip.kind || 'tag')"
                  @click="onChipClick(chip)"
                  :disabled="isLoading || isTyping"
                >{{ chip.label }}</button>
              </div>

              <!-- v1.4: 브랜드홈 검색 결과 — 이미지 그리드 (클릭 선택) -->
              <div
                v-else-if="message.role === 'assistant' && message.type === 'brand_assets'"
                class="brand-grid"
              >
                <button
                  v-for="(asset, ai) in message.assets"
                  :key="ai"
                  class="brand-asset"
                  @click="onBrandAssetClick(asset)"
                >
                  <span class="brand-asset__thumb">
                    <img :src="asset.url" :alt="asset.title" loading="lazy" @error="$event.target.style.opacity=0.2" />
                  </span>
                  <span class="brand-asset__meta">
                    <span class="brand-asset__title">{{ assetTitle(asset) }}</span>
                    <span class="brand-asset__slogan" v-if="asset.matchedSlogans && asset.matchedSlogans.length">
                      “{{ assetSlogan(asset.matchedSlogans[0]) }}”
                    </span>
                  </span>
                </button>
              </div>

              <!-- v1.4: 메시지 완성 시 인라인 프리뷰 카드 -->
              <div
                v-else-if="message.role === 'assistant' && message.type === 'message_preview'"
                class="inline-preview"
              >
                <div class="inline-preview__caption" v-if="message.caption">{{ message.caption }}</div>
                <div class="rcs-preview-frame">
                  <div class="rcs-topbar">
                    <span class="rcs-back">‹</span>
                    <span class="rcs-brand">{{ message.preview.brand }}</span>
                  </div>
                  <div class="rcs-card">
                    <div class="rcs-media" v-if="message.preview.media">
                      <img :src="message.preview.media" alt="" @error="$event.target.style.display='none'" />
                    </div>
                    <div class="rcs-media rcs-media--empty" v-else>🖼</div>
                    <div class="rcs-title" v-if="message.preview.title">{{ message.preview.title }}</div>
                    <div class="rcs-text" v-if="message.preview.body">{{ message.preview.body }}</div>
                    <div class="rcs-footer" v-if="message.preview.footer">{{ message.preview.footer }}</div>
                    <button class="rcs-btn" v-if="message.preview.buttonText">{{ message.preview.buttonText }}</button>
                  </div>
                </div>
              </div>

              <div
                class="message-bubble"
                v-else-if="message.role === 'assistant'"
                v-html="formatMessageHtml(message.text)"
              ></div>

              <div
                class="message-bubble"
                v-else
              >
                {{ message.text }}
              </div>
            </div>

            <div v-if="isLoading" class="message-row assistant">
              <div class="message-bubble loading">
                {{ uiText.loading }}
              </div>
            </div>
          </div>

          <div class="chat-input-wrap">
            <div class="chat-disclaimer">{{ uiText.disclaimer }}</div>
            <div class="chat-input-row">
              <textarea
                v-model="userInput"
                rows="1"
                class="chat-input"
                :placeholder="uiText.placeholder"
                @keydown="handleKeydown"
                @compositionstart="handleCompositionStart"
                @compositionend="handleCompositionEnd"
              ></textarea>

              <button
                class="send-btn send-btn--circle"
                @click="sendMessage()"
                :disabled="isLoading || isTyping"
                :aria-label="uiText.send"
              >
                <span v-if="isLoading">{{ uiText.sending }}</span>
                <span v-else class="send-arrow">↑</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  `,
}).mount("#app");