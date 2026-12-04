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

    function detectUiLanguage(ctx) {
      const lang = (ctx?.language || "").toLowerCase();
      if (lang.startsWith("ko")) return "ko";
      return "en";
    }

    const uiText = computed(() => {
      if (uiLanguage.value === "ko") {
        return {
          kicker: "INNO-AXON AI",
          title: "Campaign Assistant",
          placeholder: "예: VIP 고객 대상 캠페인으로 좌측 화면을 셋업해줘.",
          send: "전송",
          sending: "...",
          loading: "답변을 준비하고 있어요...",
          languageChanged: "좋아요. 콘솔 언어를 한국어로 맞췄습니다. 이후 응답도 한국어로 이어갈게요.",
        };
      }

      return {
        kicker: "INNO-AXON AI",
        title: "Campaign Assistant",
        placeholder: "Try: Great, set up the left side for a VIP customer campaign.",
        send: "Send",
        sending: "...",
        loading: "Thinking through the Answers...",
        languageChanged: "Great. I switched the console to English and will continue in English.",
      };
    });

    function buildInitialMessage(ctx) {
      const lang = detectUiLanguage(ctx);
      responseLanguage.value = lang;
      uiLanguage.value = lang;

      if (lang === "ko") {
        return (
          "WhatsApp 채널 메시지를 준비하고 계시네요.\n" +
          "캠페인 방향 제안부터 좌측 화면 반영까지 같이 도와드릴게요.\n" +
          "어떤 타겟을 생각하고 계신가요?"
        );
      }

      return (
        "It looks like you're preparing a WhatsApp campaign.\n" +
        "I can help shape the campaign direction and update the left-side setup.\n" +
        "Who is the target audience?"
      );
    }

    function sendActionsToHost(actions) {
      if (!Array.isArray(actions) || !actions.length) return;

      window.parent.postMessage(
        {
          type: "HOST_ACTIONS",
          payload: { actions },
        },
        "*"
      );
    }

    async function callConsoleApi(text) {
      isLoading.value = true;

      try {
        const res = await fetch("/api/console/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            context: context.value,
            userInput: text,
            messages: messages.value,
          }),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();

        if (data.responseLanguage && typeof data.responseLanguage === "string") {
          responseLanguage.value = data.responseLanguage;
        }

        if (data.assistantMessage) {
          addAssistantMessage(data.assistantMessage);
        }

        if (Array.isArray(data.actions) && data.actions.length) {
          sendActionsToHost(data.actions);
        }

        if (data.followUp) {
          addAssistantMessage(data.followUp);
        }
      } catch (error) {
        console.error("console api error:", error);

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
      if (!text || isLoading.value) return;

      addUserMessage(text);

      userInput.value = "";
      await nextTick();

      const textarea = document.querySelector(".chat-input");
      if (textarea) {
        textarea.value = "";
      }

      await callConsoleApi(text);
    }

    function handleKeydown(event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
      }
    }

    function notifyReady() {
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
          context.value = data.payload;

          const nextLang = detectUiLanguage(data.payload);
          const prevLang = lastContextLanguage.value;

          uiLanguage.value = nextLang;
          responseLanguage.value = nextLang;
          lastContextLanguage.value = nextLang;

          if (!messages.value.length) {
            addAssistantMessage(buildInitialMessage(data.payload));
            return;
          }

          if (prevLang && prevLang !== nextLang) {
            addAssistantMessage(uiText.value.languageChanged);
          }
        }

        if (data.type === "HOST_ACTION_RESULT") {
          const ok = data.payload?.ok;
          const message = data.payload?.message;

          if (ok) {
            addAssistantMessage(
              message ||
                (uiLanguage.value === "ko"
                  ? "좋습니다. 좌측 화면에 반영했습니다."
                  : "Done. I updated the left-side setup.")
            );
          } else {
            addAssistantMessage(
              message ||
                (uiLanguage.value === "ko"
                  ? "좌측 화면 반영에 실패했습니다. 다시 시도해 주세요."
                  : "I couldn't update the left-side setup.")
            );
          }
        }
      });

      notifyReady();
    });

    return {
      isLoading,
      userInput,
      messages,
      chatBodyRef,
      responseLanguage,
      uiText,
      sendMessage,
      handleKeydown,
    };
  },

  template: `
    <div class="console-shell">
      <div class="console-wrap">
        <header class="console-header">
          <div class="console-kicker">{{ uiText.kicker }}</div>
          <h1 class="console-title">{{ uiText.title }}</h1>
        </header>

        <section class="console-panel">
          <div class="chat-body" ref="chatBodyRef">
            <div
              v-for="(message, idx) in messages"
              :key="idx"
              class="message-row"
              :class="message.role"
            >
              <div class="message-bubble">{{ message.text }}</div>
            </div>

            <div v-if="isLoading" class="message-row assistant">
              <div class="message-bubble loading">
                {{ uiText.loading }}
              </div>
            </div>
          </div>

          <div class="chat-input-wrap">
            <textarea
              v-model="userInput"
              rows="3"
              class="chat-input"
              :placeholder="uiText.placeholder"
              @keydown="handleKeydown"
            ></textarea>

            <button
              class="send-btn"
              @click="sendMessage()"
              :disabled="isLoading"
            >
              {{ isLoading ? uiText.sending : uiText.send }}
            </button>
          </div>
        </section>
      </div>
    </div>
  `,
}).mount("#app");