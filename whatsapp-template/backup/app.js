const { createApp, reactive, ref, watch, onMounted } = Vue;

createApp({
  setup() {
    const panelOpen = ref(false);
    const selectedCategory = ref("marketing");
    const selectedMessageType = ref("text");
    const headerEnabled = ref(true);

    const form = reactive({
      businessProfile: "",
      senderNumber: "",
      templateName: "",
      language: "en",
      header: "Enter your message header.",
      body: "Enter your message body.",
      buttonText: "Enter button text.",
      brief: "",
    });

    function togglePanel() {
      panelOpen.value = !panelOpen.value;
      if (panelOpen.value) {
        setTimeout(sendContextToConsole, 200);
      }
    }

    function resetForm() {
      form.businessProfile = "";
      form.senderNumber = "";
      form.templateName = "";
      form.language = "en";
      form.header = "Enter your message header.";
      form.body = "Enter your message body.";
      form.buttonText = "Enter button text.";
      form.brief = "";
      selectedCategory.value = "marketing";
      selectedMessageType.value = "text";
      headerEnabled.value = true;
    }

    function buildHostContext() {
      return {
        page: "whatsapp-template-register",
        channel: "WhatsApp",
        module: form.language === "ko" ? "템플릿 등록" : "template registration",
        businessProfile: form.businessProfile,
        senderNumber: form.senderNumber,
        language: form.language,
        category: selectedCategory.value,
        messageType: selectedMessageType.value,
        templateName: form.templateName,
        header: form.header,
        body: form.body,
        buttonText: form.buttonText,
        brief: form.brief,
      };
    }

    function sendContextToConsole() {
      const iframe = document.getElementById("crm-console-frame");
      if (!iframe || !iframe.contentWindow) return;

      iframe.contentWindow.postMessage(
        {
          type: "HOST_CONTEXT",
          payload: buildHostContext(),
        },
        "*"
      );
    }

    function sendActionResultToConsole(ok, message) {
      const iframe = document.getElementById("crm-console-frame");
      if (!iframe || !iframe.contentWindow) return;

      iframe.contentWindow.postMessage(
        {
          type: "HOST_ACTION_RESULT",
          payload: { ok, message },
        },
        "*"
      );
    }

    function applyActions(actions = []) {
      try {
        const applied = [];

        actions.forEach((action) => {
          if (!action || !action.type) return;

          if (action.type === "fill_form") {
            const fields = action.fields || {};

            if (fields.templateName !== undefined) {
              form.templateName = fields.templateName;
              applied.push("templateName");
            }
            if (fields.header !== undefined) {
              form.header = fields.header;
              headerEnabled.value = true;
              applied.push("header");
            }
            if (fields.body !== undefined) {
              form.body = fields.body;
              applied.push("body");
            }
            if (fields.buttonText !== undefined) {
              form.buttonText = fields.buttonText;
              applied.push("buttonText");
            }
            if (fields.businessProfile !== undefined) {
              form.businessProfile = fields.businessProfile;
              applied.push("businessProfile");
            }
            if (fields.senderNumber !== undefined) {
              form.senderNumber = fields.senderNumber;
              applied.push("senderNumber");
            }
            if (fields.language !== undefined) {
              form.language = fields.language;
              applied.push("language");
            }
            if (fields.brief !== undefined) {
              form.brief = fields.brief;
              applied.push("brief");
            }
          }

          if (action.type === "patch_field") {
            const field = action.field;
            const value = action.value;

            if (field && Object.prototype.hasOwnProperty.call(form, field)) {
              form[field] = value;
              if (field === "header") {
                headerEnabled.value = true;
              }
              applied.push(field);
            }
          }

          if (action.type === "set_category" && action.value) {
            selectedCategory.value = action.value;
            applied.push("category");
          }

          if (action.type === "set_message_type" && action.value) {
            selectedMessageType.value = action.value;
            applied.push("messageType");
          }

          if (action.type === "clear_field" && action.field) {
            const field = action.field;
            if (Object.prototype.hasOwnProperty.call(form, field)) {
              form[field] = "";
              if (field === "header") {
                headerEnabled.value = false;
              }
              applied.push(field);
            }
          }
        });

        const msg =
          applied.length > 0
            ? form.language === "ko"
              ? `좋습니다. 좌측 화면에 반영했습니다: ${applied.join(", ")}`
              : `Done. Updated the left-side form: ${applied.join(", ")}`
            : form.language === "ko"
              ? "반영할 변경 사항이 없었습니다."
              : "No changes were applied.";

        sendActionResultToConsole(true, msg);
        setTimeout(sendContextToConsole, 50);
      } catch (error) {
        console.error("applyActions error:", error);
        sendActionResultToConsole(
          false,
          form.language === "ko"
            ? "좌측 화면 반영 중 오류가 발생했습니다."
            : "There was a problem updating the left-side form."
        );
      }
    }

    watch(headerEnabled, (enabled) => {
      if (!enabled) {
        form.header = "";
      } else if (!form.header) {
        form.header =
          form.language === "ko"
            ? "메시지 헤더를 입력해 주세요."
            : "Enter your message header.";
      }
    });

    watch(
      () => form.language,
      (lang) => {
        const isKo = lang === "ko";

        if (
          form.header === "Enter your message header." ||
          form.header === "메시지 헤더를 입력해 주세요." ||
          form.header === ""
        ) {
          form.header = headerEnabled.value
            ? isKo
              ? "메시지 헤더를 입력해 주세요."
              : "Enter your message header."
            : "";
        }

        if (
          form.body === "Enter your message body." ||
          form.body === "메시지 본문을 입력해 주세요."
        ) {
          form.body = isKo
            ? "메시지 본문을 입력해 주세요."
            : "Enter your message body.";
        }

        if (
          form.buttonText === "Enter button text." ||
          form.buttonText === "버튼 문구를 입력해 주세요."
        ) {
          form.buttonText = isKo
            ? "버튼 문구를 입력해 주세요."
            : "Enter button text.";
        }
      }
    );

    watch(
      () => ({
        businessProfile: form.businessProfile,
        senderNumber: form.senderNumber,
        templateName: form.templateName,
        language: form.language,
        header: form.header,
        body: form.body,
        buttonText: form.buttonText,
        brief: form.brief,
        category: selectedCategory.value,
        messageType: selectedMessageType.value,
        panelOpen: panelOpen.value,
      }),
      () => {
        if (panelOpen.value) {
          setTimeout(sendContextToConsole, 50);
        }
      },
      { deep: true }
    );

    onMounted(() => {
      window.addEventListener("message", (event) => {
        const data = event.data || {};

        if (data.type === "CONSOLE_READY") {
          sendContextToConsole();
        }

        if (data.type === "HOST_ACTIONS") {
          applyActions(data.payload?.actions || []);
        }
      });
    });

    return {
      panelOpen,
      selectedCategory,
      selectedMessageType,
      headerEnabled,
      form,
      togglePanel,
      resetForm,
    };
  },

  template: `
    <div class="page-shell">
      <header class="topbar">
        <div class="topbar__left">HMG WhatsApp (STG)</div>
        <div class="topbar__right">×</div>
      </header>

      <div class="content-shell">
        <main class="main-area">
          <section class="page-header">
            <div class="page-title">WhatsApp</div>
            <nav class="page-tabs">
              <button class="page-tab">Message Creation</button>
              <button class="page-tab">Delivery History</button>
              <button class="page-tab active">Template Registration</button>
              <button class="page-tab">Template Search</button>
            </nav>
          </section>

          <section class="main-card">
            <div class="section-title">◆ Template Registration</div>

            <div class="form-grid two-col">
              <div class="form-group">
                <label>{{ form.language === 'ko' ? '비즈니스 프로필' : 'Business Profile' }}</label>
                <select v-model="form.businessProfile">
                  <option value="">{{ form.language === 'ko' ? '비즈니스 프로필 선택' : 'Select business profile' }}</option>
                  <option>Hyundai</option>
                  <option>Kia</option>
                </select>
              </div>

              <div class="form-group">
                <label>{{ form.language === 'ko' ? '발신번호' : 'Sender Number' }}</label>
                <select v-model="form.senderNumber">
                  <option value="">{{ form.language === 'ko' ? '발신번호 선택' : 'Select sender number' }}</option>
                  <option>15557421825</option>
                  <option>15550123456</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label>{{ form.language === 'ko' ? '템플릿 이름' : 'Template Name' }}</label>
              <input
                v-model="form.templateName"
                type="text"
                :placeholder="form.language === 'ko' ? '템플릿 이름을 입력해 주세요.' : 'Enter template name.'"
              />
            </div>

            <div class="form-grid one-third">
              <div class="form-group">
                <label>{{ form.language === 'ko' ? '언어' : 'Language' }}</label>
                <select v-model="form.language">
                  <option value="en">English</option>
                  <option value="ko">Korean</option>
                </select>
              </div>
            </div>

            <div class="divider"></div>

            <div class="option-block">
              <div class="option-label">{{ form.language === 'ko' ? '카테고리' : 'Category' }}</div>
              <div class="chip-row">
                <button class="chip" :class="{ active: selectedCategory === 'marketing' }" @click="selectedCategory = 'marketing'">
                  {{ form.language === 'ko' ? '마케팅' : 'Marketing' }}
                </button>
                <button class="chip" :class="{ active: selectedCategory === 'utility' }" @click="selectedCategory = 'utility'">
                  {{ form.language === 'ko' ? '유틸리티' : 'Utility' }}
                </button>
                <button class="chip" :class="{ active: selectedCategory === 'auth' }" @click="selectedCategory = 'auth'">
                  {{ form.language === 'ko' ? '인증' : 'Authentication' }}
                </button>
              </div>
            </div>

            <div class="option-block">
              <div class="option-label">{{ form.language === 'ko' ? '메시지 유형' : 'Message Type' }}</div>
              <div class="chip-row">
                <button class="chip" :class="{ active: selectedMessageType === 'text' }" @click="selectedMessageType = 'text'">
                  {{ form.language === 'ko' ? '텍스트' : 'Text' }}
                </button>
                <button class="chip" :class="{ active: selectedMessageType === 'richMedia' }" @click="selectedMessageType = 'richMedia'">
                  {{ form.language === 'ko' ? '리치 미디어' : 'Rich Media' }}
                </button>
                <button class="chip" :class="{ active: selectedMessageType === 'carousel' }" @click="selectedMessageType = 'carousel'">
                  {{ form.language === 'ko' ? '캐러셀' : 'Carousel' }}
                </button>
                <button class="chip disabled">
                  {{ form.language === 'ko' ? '인증' : 'Auth' }}
                </button>
              </div>
            </div>

            <div class="form-group">
              <div class="field-head">
                <label>{{ form.language === 'ko' ? '헤더' : 'Header' }}</label>
                <label class="switch-line">
                  <span>{{ form.language === 'ko' ? '포함' : 'Include' }}</span>
                  <input type="checkbox" v-model="headerEnabled" />
                </label>
              </div>
              <textarea
                v-model="form.header"
                rows="3"
                :disabled="!headerEnabled"
                :placeholder="form.language === 'ko' ? '메시지 헤더를 입력해 주세요.' : 'Enter your message header.'"
              ></textarea>
            </div>

            <div class="form-group">
              <label>{{ form.language === 'ko' ? '바디' : 'Body' }}</label>
              <textarea
                v-model="form.body"
                rows="6"
                :placeholder="form.language === 'ko' ? '메시지 본문을 입력해 주세요.' : 'Enter your message body.'"
              ></textarea>
            </div>

            <div class="form-group">
              <label>{{ form.language === 'ko' ? '버튼 텍스트' : 'Button Text' }}</label>
              <input
                v-model="form.buttonText"
                type="text"
                :placeholder="form.language === 'ko' ? '버튼 문구를 입력해 주세요.' : 'Enter button text.'"
              />
            </div>

            <div class="form-group">
              <label>{{ form.language === 'ko' ? '브리프' : 'Brief' }}</label>
              <textarea
                v-model="form.brief"
                rows="4"
                :placeholder="form.language === 'ko' ? '간단한 캠페인 브리프를 입력해 주세요.' : 'Enter a brief for the campaign.'"
              ></textarea>
            </div>

            <div class="action-row">
              <button class="btn btn-secondary" @click="resetForm">
                {{ form.language === 'ko' ? '초기화' : 'Reset' }}
              </button>
            </div>
          </section>
        </main>

        <aside class="preview-area">
          <div class="preview-title">{{ form.language === 'ko' ? '미리보기' : 'Preview' }}</div>
          <div class="phone-frame">
            <div class="phone-header">
              <div class="phone-back">‹</div>
              <div>
                <div class="phone-brand">Hyundai</div>
                <div class="phone-sub">
                  {{ form.language === 'ko' ? '비즈니스 계정' : 'Business Account' }}
                </div>
              </div>
            </div>

            <div class="bubble">
              <div v-if="headerEnabled && form.header" class="bubble-header">
                {{ form.header }}
              </div>
              <div class="bubble-body">{{ form.body }}</div>
              <div class="bubble-button">{{ form.buttonText }}</div>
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
        <aside v-if="panelOpen" class="side-panel side-panel--iframe">
          <div class="side-panel__header">
          <div>
            <div class="side-panel__title">INNO-AXON</div>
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