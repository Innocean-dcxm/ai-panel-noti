const { createApp, reactive, ref, computed, watch, onMounted, nextTick } = Vue;

createApp({
  setup() {
    const panelOpen = ref(false);
    const sessionId = ref("");
    const consoleReady = ref(false);
    const mediaImgError = ref(false); // v1.4: 좌측 프리뷰 미디어 로드 실패 플래그

    const categoryOptions = [
      { value: "marketing", labelKo: "마케팅", labelEn: "Marketing" },
      { value: "utility", labelKo: "유틸리티", labelEn: "Utility" },
      { value: "auth", labelKo: "인증", labelEn: "Authentication" },
    ];

    const messageTypeOptions = [
      { value: "text", labelKo: "텍스트", labelEn: "Text" },
      { value: "richMedia", labelKo: "리치 미디어", labelEn: "Rich Media" },
      { value: "carousel", labelKo: "캐러셀", labelEn: "Carousel" },
      { value: "auth", labelKo: "인증", labelEn: "Authentication" },
    ];

    const headerTypeOptions = [
      { value: "image", labelKo: "이미지", labelEn: "Image" },
      { value: "video", labelKo: "비디오", labelEn: "Video" },
      { value: "document", labelKo: "문서", labelEn: "Document" },
      { value: "text", labelKo: "텍스트", labelEn: "Text" },
    ];

    const languageOptions = [
      { value: "en", label: "English" },
      { value: "ko", label: "Korean" },
    ];

    const quickReplyTypeOptions = [
      { value: "quickReply", labelKo: "빠른 답변", labelEn: "Quick Reply" },
      { value: "url", labelKo: "URL", labelEn: "URL" },
      { value: "call", labelKo: "전화", labelEn: "Call" },
    ];

    const businessProfiles = [
      "Hyundai-Default",
      "Hyundai Sales KR",
      "Hyundai CRM Global",
    ];

    const senderNumbers = [
      "Sender(Default)",
      "15557421825",
      "15550123456",
    ];

    const form = reactive({
      businessProfile: "Hyundai-Default",
      senderNumber: "Sender(Default)",
      templateName: "summer_drive_offer_en",
      language: "en",
      category: "marketing",
      messageType: "richMedia",
      headerEnabled: true,
      headerType: "image",
      headerMediaValue: "https://assets.hyundai.com/campaign/summer-drive.jpg",
      body:
        "Hello {{customer_name}} 😊\n{{brand_name}} has prepared a special offer just for you.",
      bodyExamples: ["{{customer_name}}", "{{brand_name}}"],
      footerEnabled: true,
      footer:
        "This message was sent to customers who consented to marketing communications.\nIf you no longer wish to receive these, please block this channel.",
      buttonEnabled: true,
      buttonType: "quickReply",
      buttonText: "Yes",
      buttonExtra: "",
      brief: "Summer season test-drive WhatsApp campaign",
      selectedPersona: null,
      personas: [],
      inferredContext: null,
      campaignSuggestion: null,
    });

    function toPlainObject(value) {
      try {
        return JSON.parse(JSON.stringify(value));
      } catch (error) {
        console.error("[Host] toPlainObject failed:", error);
        return null;
      }
    }

    const ui = computed(() => {
      const isKo = form.language === "ko";
      return {
        pageTitle: "WhatsApp",
        tabs: isKo
          ? ["메시지 작성", "발송 내역", "템플릿 등록", "템플릿 조회"]
          : ["Message Creation", "Delivery History", "Template Registration", "Template Search"],
        sectionTitle: isKo ? "메시지 작성" : "Message Creation",
        businessProfile: isKo ? "비즈니스 프로필" : "Business Profile",
        senderNumber: isKo ? "발신번호" : "Sender Number",
        templateName: isKo ? "템플릿 이름" : "Template Name",
        templateSearch: isKo ? "템플릿 조회" : "Template Search",
        language: isKo ? "언어" : "Language",
        category: isKo ? "카테고리" : "Category",
        messageType: isKo ? "메시지 유형" : "Message Type",
        header: isKo ? "헤더" : "Header",
        body: isKo ? "바디" : "Body",
        footer: isKo ? "푸터" : "Footer",
        button: isKo ? "버튼" : "Button",
        include: isKo ? "포함" : "Include",
        select: "Select",
        url: "URL",
        preview: isKo ? "미리보기" : "Preview",
        businessAccount: isKo ? "비즈니스계정" : "Business Account",
        reset: isKo ? "초기화" : "Reset",
        exampleHints: isKo
          ? "버튼과 함께 전송할 추가 정보를 설정해 주세요."
          : "Set additional information to send with the button.",
        mediaValueLabel: isKo ? "미디어 경로" : "Media Path",
        applyMessage: isKo
          ? "좋습니다. 좌측 화면에 반영했습니다"
          : "Done. Updated the left-side form",
        noChanges: isKo ? "반영할 변경 사항이 없었습니다." : "No changes were applied.",
        applyError: isKo
          ? "좌측 화면 반영 중 오류가 발생했습니다."
          : "There was a problem updating the left-side form.",
        cancel: isKo ? "취소" : "Cancel",
        confirm: isKo ? "확인" : "Confirm",
      };
    });

    const previewBody = computed(() => {
      return form.bodyExamples.reduce((acc, item) => {
        if (item === "{{customer_name}}") return acc.replaceAll(item, "Customer_name");
        if (item === "{{brand_name}}") return acc.replaceAll(item, "brand_name");
        return acc;
      }, form.body);
    });

    const previewBodyLines = computed(() => {
      return previewBody.value.split("\n").filter(Boolean);
    });

    const previewFooterLines = computed(() => {
      return form.footer.split("\n").filter(Boolean);
    });

    const activeCategoryLabel = computed(() => {
      const found = categoryOptions.find((x) => x.value === form.category);
      return found ? (form.language === "ko" ? found.labelKo : found.labelEn) : "";
    });

    const activeMessageTypeLabel = computed(() => {
      const found = messageTypeOptions.find((x) => x.value === form.messageType);
      return found ? (form.language === "ko" ? found.labelKo : found.labelEn) : "";
    });

    function getConsoleFrameWindow() {
      const iframe = document.getElementById("crm-console-frame");
      if (!iframe || !iframe.contentWindow) return null;
      return iframe.contentWindow;
    }

    function togglePanel() {
      panelOpen.value = !panelOpen.value;

      if (panelOpen.value) {
        nextTick(() => {
          setTimeout(() => {
            sendContextToConsole();
          }, 180);
        });
      }
    }

    function resetForm() {
      form.businessProfile = "Hyundai-Default";
      form.senderNumber = "Sender(Default)";
      form.templateName = form.language === "ko" ? "summer_drive_offer_kr" : "summer_drive_offer_en";
      form.category = "marketing";
      form.messageType = "richMedia";
      form.headerEnabled = true;
      form.headerType = "image";
      form.headerMediaValue = "https://assets.hyundai.com/campaign/summer-drive.jpg";
      form.body =
        form.language === "ko"
          ? "안녕하세요 {{customer_name}}님 😊\n{{brand_name}}에서 {{customer_name}}님께 특별 할인 혜택을 준비했습니다."
          : "Hello {{customer_name}} 😊\n{{brand_name}} has prepared a special discount for you.";
      form.bodyExamples = ["{{customer_name}}", "{{brand_name}}"];
      form.footerEnabled = true;
      form.footer =
        form.language === "ko"
          ? "본 메시지는 마케팅 정보 수신에 동의한 고객에게 발송되었습니다.\n수신을 원하지 않으실 경우 채널을 차단해주세요."
          : "This message was sent to customers who agreed to receive marketing messages.\nIf you no longer wish to receive these messages, please block this channel.";
      form.buttonEnabled = true;
      form.buttonType = "quickReply";
      form.buttonText = form.language === "ko" ? "예" : "Yes";
      form.buttonExtra = "";
      form.brief =
        form.language === "ko"
          ? "여름 시즌 시승 유도형 WhatsApp 캠페인"
          : "Summer-season WhatsApp campaign for test-drive conversion";
      form.selectedPersona = null;
      form.personas = [];
      form.inferredContext = null;
      form.campaignSuggestion = null;
    }

    function extractProductFromBriefOrTemplate() {
      const candidates = [
        form.brief,
        form.templateName,
        form.body,
      ].join(" ").toLowerCase();

      const products = [
        "팰리세이드",
        "캐스퍼",
        "아이오닉 5",
        "아이오닉5",
        "아이오닉 6",
        "아이오닉6",
        "넥쏘",
        "싼타페",
        "투싼",
        "코나",
        "아반떼",
        "쏘나타",
        "palisade",
        "casper",
        "ioniq 5",
        "ioniq 6",
        "nexo",
        "santa fe",
        "tucson",
        "kona",
        "avante",
        "sonata",
      ];

      const found = products.find((item) => candidates.includes(item.toLowerCase()));
      return found || null;
    }

    function buildHostContext() {
      const payload = {
        sessionId: sessionId.value || "",
        page: "whatsapp-message-compose",
        channel: "whatsapp",
        channelLabel: "WhatsApp",
        module: form.language === "ko" ? "메시지 작성" : "message creation",
        businessProfile: form.businessProfile,
        senderNumber: form.senderNumber,
        language: form.language,
        category: form.category,
        messageType: form.messageType,
        headerType: form.headerType,
        templateName: form.templateName,
        header: form.headerMediaValue,
        body: form.body,
        footer: form.footer,
        buttonText: form.buttonText,
        // v1.4: sidepanel 프리뷰 렌더용 필드
        previewBody: previewBody.value,
        headerEnabled: form.headerEnabled,
        headerMediaValue: form.headerMediaValue,
        footerEnabled: form.footerEnabled,
        buttonEnabled: form.buttonEnabled,
        brief: form.brief,
        product: extractProductFromBriefOrTemplate(),
        selectedPersona: form.selectedPersona || null,
        personas: Array.isArray(form.personas) ? form.personas : [],
        inferredContext: form.inferredContext || null,
        campaignSuggestion: form.campaignSuggestion || null,
      };

      return toPlainObject(payload);
    }

    function sendContextToConsole() {
      const frameWindow = getConsoleFrameWindow();
      if (!frameWindow) return;

      const payload = buildHostContext();
      if (!payload) {
        console.error("[Host] HOST_CONTEXT payload is invalid");
        return;
      }

      console.log("[Host] send HOST_CONTEXT:", payload);

      frameWindow.postMessage(
        {
          type: "HOST_CONTEXT",
          payload,
        },
        "*"
      );
    }

    function sendActionResultToConsole(ok, message) {
      const frameWindow = getConsoleFrameWindow();
      if (!frameWindow) return;

      console.log("[Host] send HOST_ACTION_RESULT:", { ok, message });

      frameWindow.postMessage(
        {
          type: "HOST_ACTION_RESULT",
          payload: { ok, message },
        },
        "*"
      );
    }

    function applyField(field, value, applied) {
      if (field === "header" || field === "headerMediaValue") {
        form.headerMediaValue = value || "";
        form.headerEnabled = !!value;
        applied.push("header");
        return;
      }

      if (field === "headerType") {
        form.headerType = value || "image";
        applied.push("headerType");
        return;
      }

      if (field === "templateName") {
        form.templateName = value || "";
        applied.push("templateName");
        return;
      }

      if (field === "body") {
        form.body = value || "";
        applied.push("body");
        return;
      }

      if (field === "buttonText") {
        form.buttonText = value || "";
        form.buttonEnabled = true;
        applied.push("buttonText");
        return;
      }

      if (field === "brief") {
        form.brief = value || "";
        applied.push("brief");
        return;
      }

      if (field === "businessProfile") {
        form.businessProfile = value || form.businessProfile;
        applied.push("businessProfile");
        return;
      }

      if (field === "senderNumber") {
        form.senderNumber = value || form.senderNumber;
        applied.push("senderNumber");
        return;
      }

      if (field === "language") {
        form.language = value || form.language;
        applied.push("language");
        return;
      }

      if (Object.prototype.hasOwnProperty.call(form, field)) {
        form[field] = value;
        applied.push(field);
      }
    }

    function clearField(field, applied) {
      if (field === "header") {
        form.headerMediaValue = "";
        form.headerEnabled = false;
        applied.push("header");
        return;
      }

      if (field === "buttonText") {
        form.buttonText = "";
        applied.push("buttonText");
        return;
      }

      if (field === "brief") {
        form.brief = "";
        applied.push("brief");
        return;
      }

      if (field === "body") {
        form.body = "";
        applied.push("body");
        return;
      }

      if (field === "templateName") {
        form.templateName = "";
        applied.push("templateName");
        return;
      }

      if (Object.prototype.hasOwnProperty.call(form, field)) {
        form[field] = "";
        applied.push(field);
      }
    }

    function applyActions(actions = []) {
      try {
        console.log("[Host] received actions:", actions);

        const applied = [];

        actions.forEach((action) => {
          if (!action || !action.type) return;

          if (action.type === "fill_form") {
            const fields = action.fields || {};
            Object.entries(fields).forEach(([field, value]) => {
              applyField(field, value, applied);
            });
          }

          if (action.type === "patch_field") {
            applyField(action.field, action.value, applied);
          }

          if (action.type === "set_category" && action.value) {
            form.category = action.value;
            applied.push("category");
          }

          if (action.type === "set_message_type" && action.value) {
            form.messageType = action.value;
            applied.push("messageType");
          }

          if (action.type === "clear_field" && action.field) {
            clearField(action.field, applied);
          }
        });

        const uniqueApplied = [...new Set(applied)];

        const message =
          uniqueApplied.length > 0
            ? `${ui.value.applyMessage}: ${uniqueApplied.join(", ")}`
            : ui.value.noChanges;

        sendActionResultToConsole(true, message);

        setTimeout(() => {
          sendContextToConsole();
        }, 80);
      } catch (error) {
        console.error("[Host] applyActions error:", error);
        sendActionResultToConsole(false, ui.value.applyError);
      }
    }

    // v1.4: 미디어 URL 변경 시 에러 플래그 리셋 (새 이미지 재시도)
    watch(
      () => form.headerMediaValue,
      () => { mediaImgError.value = false; }
    );

    watch(
      () => form.language,
      (lang) => {
        if (
          !form.templateName ||
          form.templateName === "summer_drive_offer_kr" ||
          form.templateName === "summer_drive_offer_en"
        ) {
          form.templateName = lang === "ko" ? "summer_drive_offer_kr" : "summer_drive_offer_en";
        }

        if (
          form.body === "안녕하세요 {{customer_name}}님 😊\n{{brand_name}}에서 {{customer_name}}님께 특별 할인 혜택을 준비했습니다." ||
          form.body === "Hello {{customer_name}} 😊\n{{brand_name}} has prepared a special discount for you."
        ) {
          form.body =
            lang === "ko"
              ? "안녕하세요 {{customer_name}}님 😊\n{{brand_name}}에서 {{customer_name}}님께 특별 할인 혜택을 준비했습니다."
              : "Hello {{customer_name}} 😊\n{{brand_name}} has prepared a special discount for you.";
        }

        if (
          form.footer === "본 메시지는 마케팅 정보 수신에 동의한 고객에게 발송되었습니다.\n수신을 원하지 않으실 경우 채널을 차단해주세요." ||
          form.footer === "This message was sent to customers who agreed to receive marketing messages.\nIf you no longer wish to receive these messages, please block this channel."
        ) {
          form.footer =
            lang === "ko"
              ? "본 메시지는 마케팅 정보 수신에 동의한 고객에게 발송되었습니다.\n수신을 원하지 않으실 경우 채널을 차단해주세요."
              : "This message was sent to customers who agreed to receive marketing messages.\nIf you no longer wish to receive these messages, please block this channel.";
        }

        if (form.buttonText === "Yes" || form.buttonText === "예") {
          form.buttonText = lang === "ko" ? "예" : "Yes";
        }

        if (
          form.brief === "여름 시즌 시승 유도형 WhatsApp 캠페인" ||
          form.brief === "Summer-season WhatsApp campaign for test-drive conversion"
        ) {
          form.brief =
            lang === "ko"
              ? "여름 시즌 시승 유도형 WhatsApp 캠페인"
              : "Summer-season WhatsApp campaign for test-drive conversion";
        }
      }
    );

    watch(
      () => ({
        businessProfile: form.businessProfile,
        senderNumber: form.senderNumber,
        templateName: form.templateName,
        language: form.language,
        category: form.category,
        messageType: form.messageType,
        headerEnabled: form.headerEnabled,
        headerType: form.headerType,
        headerMediaValue: form.headerMediaValue,
        body: form.body,
        footerEnabled: form.footerEnabled,
        footer: form.footer,
        buttonEnabled: form.buttonEnabled,
        buttonType: form.buttonType,
        buttonText: form.buttonText,
        buttonExtra: form.buttonExtra,
        brief: form.brief,
        selectedPersona: form.selectedPersona,
        personas: form.personas,
        inferredContext: form.inferredContext,
        campaignSuggestion: form.campaignSuggestion,
        panelOpen: panelOpen.value,
        sessionId: sessionId.value,
      }),
      () => {
        if (panelOpen.value && consoleReady.value) {
          setTimeout(sendContextToConsole, 60);
        }
      },
      { deep: true }
    );

    onMounted(() => {
      window.addEventListener("message", (event) => {
        const data = event.data || {};

        if (data.type === "CONSOLE_READY") {
          consoleReady.value = true;
          console.log("[Host] CONSOLE_READY");
          sendContextToConsole();
        }

        if (data.type === "HOST_ACTIONS") {
          console.log("[Host] HOST_ACTIONS received:", data.payload?.actions || []);
          applyActions(data.payload?.actions || []);
        }

        if (data.type === "HOST_SESSION") {
          if (data.payload?.sessionId) {
            sessionId.value = data.payload.sessionId;
            console.log("[Host] sessionId updated from console:", sessionId.value);
          }
        }

        if (data.type === "HOST_CONSOLE_STATE") {
          const payload = data.payload || {};

          if (payload.sessionId) {
            sessionId.value = payload.sessionId;
          }

          if (Array.isArray(payload.personas)) {
            form.personas = payload.personas;
          }

          if (payload.selectedPersona) {
            form.selectedPersona = payload.selectedPersona;
          }

          if (payload.inferredContext) {
            form.inferredContext = payload.inferredContext;
          }

          if (payload.campaignSuggestion) {
            form.campaignSuggestion = payload.campaignSuggestion;
          }

          console.log("[Host] HOST_CONSOLE_STATE synced:", payload);
        }
      });

      const iframe = document.getElementById("crm-console-frame");
      if (iframe) {
        iframe.addEventListener("load", () => {
          console.log("[Host] iframe loaded");
          setTimeout(sendContextToConsole, 120);
        });
      }
    });

    return {
      panelOpen,
      mediaImgError,
      sessionId,
      categoryOptions,
      messageTypeOptions,
      headerTypeOptions,
      languageOptions,
      quickReplyTypeOptions,
      businessProfiles,
      senderNumbers,
      form,
      ui,
      previewBody,
      previewBodyLines,
      previewFooterLines,
      activeCategoryLabel,
      activeMessageTypeLabel,
      togglePanel,
      resetForm,
    };
  },

  template: `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar__title">[Custom Activity Name]</div>
        <div class="topbar__close">×</div>
      </header>

      <div class="workspace">
        <section class="composer">
          <div class="service-title">WhatsApp</div>

          <div class="tab-strip">
            <button class="tab-strip__item tab-strip__item--active">{{ ui.tabs[0] }}</button>
            <button class="tab-strip__item">{{ ui.tabs[1] }}</button>
            <button class="tab-strip__item">{{ ui.tabs[2] }}</button>
            <button class="tab-strip__item">{{ ui.tabs[3] }}</button>
          </div>

          <div class="composer-card">
            <div class="section-row">
              <div class="section-label">◆ {{ ui.sectionTitle }}</div>
            </div>

            <div class="field-grid field-grid--2">
              <div class="field">
                <label>{{ ui.businessProfile }}</label>
                <select v-model="form.businessProfile">
                  <option v-for="item in businessProfiles" :key="item" :value="item">{{ item }}</option>
                </select>
              </div>

              <div class="field">
                <label>{{ ui.senderNumber }}</label>
                <select v-model="form.senderNumber">
                  <option v-for="item in senderNumbers" :key="item" :value="item">{{ item }}</option>
                </select>
              </div>
            </div>

            <div class="field-grid field-grid--template">
              <div class="field">
                <label>{{ ui.templateName }}</label>
                <input v-model="form.templateName" type="text" />
              </div>

              <div class="field field--button-inline">
                <label>&nbsp;</label>
                <button class="ghost-btn">{{ ui.templateSearch }}</button>
              </div>
            </div>

            <div class="field-grid field-grid--1-narrow">
              <div class="field">
                <label>{{ ui.language }}</label>
                <select v-model="form.language">
                  <option v-for="item in languageOptions" :key="item.value" :value="item.value">{{ item.label }}</option>
                </select>
              </div>
            </div>

            <div class="divider"></div>

            <div class="group-block">
              <div class="group-title">{{ ui.category }}</div>
              <div class="chip-row">
                <button
                  v-for="item in categoryOptions"
                  :key="item.value"
                  class="chip"
                  :class="{ 'chip--active': form.category === item.value }"
                  @click="form.category = item.value"
                >
                  {{ form.language === 'ko' ? item.labelKo : item.labelEn }}
                </button>
              </div>
            </div>

            <div class="group-block">
              <div class="group-title">{{ ui.messageType }}</div>
              <div class="chip-row">
                <button
                  v-for="item in messageTypeOptions"
                  :key="item.value"
                  class="chip"
                  :class="{ 'chip--active': form.messageType === item.value }"
                  @click="form.messageType = item.value"
                >
                  {{ form.language === 'ko' ? item.labelKo : item.labelEn }}
                </button>
              </div>
            </div>

            <div class="field">
              <div class="field-head">
                <label>{{ ui.header }}</label>
              </div>

              <div class="field-grid field-grid--header">
                <select v-model="form.headerType" class="compact-select">
                  <option v-for="item in headerTypeOptions" :key="item.value" :value="item.value">
                    {{ form.language === 'ko' ? item.labelKo : item.labelEn }}
                  </option>
                </select>
              </div>

              <div class="media-box">
                <div class="media-box__actions">
                  <button class="mini-btn">{{ ui.select }}</button>
                  <button class="mini-btn">{{ ui.url }}</button>
                </div>
                <input v-model="form.headerMediaValue" type="text" class="media-input" />
              </div>
            </div>

            <div class="field">
              <label>{{ ui.body }}</label>
              <textarea v-model="form.body" rows="5"></textarea>

              <div class="example-list">
                <div class="example-chip" v-for="item in form.bodyExamples" :key="item">{{ item }}</div>
              </div>
            </div>

            <div class="field">
              <div class="field-head">
                <label>{{ ui.footer }}</label>
                <label class="toggle-line">
                  <span>{{ ui.include }}</span>
                  <input type="checkbox" v-model="form.footerEnabled" />
                </label>
              </div>
              <textarea v-model="form.footer" rows="3" :disabled="!form.footerEnabled"></textarea>
            </div>

            <div class="field">
              <div class="field-head">
                <label>{{ ui.button }}</label>
                <label class="toggle-line">
                  <span>{{ ui.include }}</span>
                  <input type="checkbox" v-model="form.buttonEnabled" />
                </label>
              </div>

              <div class="button-builder" :class="{ 'button-builder--disabled': !form.buttonEnabled }">
                <div class="button-builder__row">
                  <select v-model="form.buttonType" :disabled="!form.buttonEnabled">
                    <option v-for="item in quickReplyTypeOptions" :key="item.value" :value="item.value">
                      {{ form.language === 'ko' ? item.labelKo : item.labelEn }}
                    </option>
                  </select>

                  <input v-model="form.buttonText" type="text" :disabled="!form.buttonEnabled" />
                </div>

                <div class="button-builder__row">
                  <input
                    v-model="form.buttonExtra"
                    type="text"
                    :disabled="!form.buttonEnabled"
                  />
                </div>

                <div class="button-builder__hint">{{ ui.exampleHints }}</div>
              </div>
            </div>

            <div class="footer-actions">
              <button class="link-btn">{{ ui.cancel }}</button>
              <div class="footer-actions__right">
                <button class="primary-outline-btn" @click="resetForm">{{ ui.reset }}</button>
                <button class="primary-btn">{{ ui.confirm }}</button>
              </div>
            </div>
          </div>
        </section>

        <aside class="preview-panel">
          <div class="preview-device">
            <div class="preview-device__header">
              <div class="preview-device__back-wrap">
                <div class="preview-device__back">‹</div>
              </div>

              <div class="preview-device__brand-wrap">
                <div class="preview-device__logo">
                  <span class="preview-device__logo-text">H</span>
                </div>
                <div class="preview-device__brand-copy">
                  <div class="preview-device__brand">Hyundai</div>
                  <div class="preview-device__sub">{{ ui.businessAccount }}</div>
                </div>
              </div>
            </div>

            <div class="preview-message-area">
              <div class="preview-card">
                <div v-if="form.headerEnabled" class="preview-card__media">
                  <img
                    v-if="form.headerType === 'image' && form.headerMediaValue && !mediaImgError"
                    :src="form.headerMediaValue"
                    class="preview-card__media-img"
                    alt=""
                    @error="mediaImgError = true"
                    @load="mediaImgError = false"
                  />
                  <div v-else class="preview-card__media-frame">
                    <div class="preview-card__media-icon"></div>
                  </div>
                </div>

                <div class="preview-card__body">
                  <div
                    v-for="(line, idx) in previewBodyLines"
                    :key="'body-' + idx"
                    class="preview-card__body-line"
                  >
                    {{ line }}
                  </div>
                </div>

                <div v-if="form.footerEnabled" class="preview-card__footer">
                  <div
                    v-for="(line, idx) in previewFooterLines"
                    :key="'footer-' + idx"
                    class="preview-card__footer-line"
                  >
                    {{ line }}
                  </div>
                </div>

                <div v-if="form.buttonEnabled" class="preview-card__button">
                  <span class="preview-card__button-icon">↩</span>
                  <span class="preview-card__button-text">{{ form.buttonText }}</span>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <button
        class="floating-orb-btn"
        :class="{ open: panelOpen }"
        @click="togglePanel"
        :aria-label="panelOpen ? 'Close AI Console' : 'Open AI Console'"
        :title="panelOpen ? 'Close AI Console' : 'Open AI Console'"
      >
        <span class="orb-ring orb-ring--outer"></span>
        <span class="orb-ring orb-ring--middle"></span>
        <span class="orb-core"></span>
        <span class="orb-dot orb-dot--1"></span>
        <span class="orb-dot orb-dot--2"></span>
        <span class="orb-particle orb-particle--1"></span>
        <span class="orb-particle orb-particle--2"></span>
        <span class="orb-particle orb-particle--3"></span>
        <span class="orb-particle orb-particle--4"></span>
        <span class="orb-bloom orb-bloom--1"></span>
        <span class="orb-bloom orb-bloom--2"></span>
        <span class="orb-bloom orb-bloom--3"></span>
      </button>

      <transition name="slide-panel">
        <aside v-show="panelOpen" class="side-panel side-panel--iframe">
          <div class="side-panel__header">
            <div>
              <div class="side-panel__eyebrow">Hyundai</div>
              <div class="side-panel__title">Connex Messaging Standard</div>
            </div>
            <button class="icon-btn" @click="togglePanel">✕</button>
          </div>

          <iframe
            id="crm-console-frame"
            class="side-panel-frame"
            src="/sidepanel/"
            title="Marketing CRM Console"
          ></iframe>
        </aside>
      </transition>
    </div>
  `,
}).mount("#app");