/**
 * AI Panel Settings UI
 * ------------------------------------------------------------
 * 마케터가 8개 정책을 UI에서 CRUD 할 수 있는 단일 페이지.
 * 서버 API: /api/settings/{category}
 */

const { createApp, ref, computed, onMounted } = Vue;

const CATEGORIES = [
  {
    id: "channels",
    label: "📡 채널",
    subtitle: "WhatsApp / RCS / HeadUnit 등 발송 채널",
    fields: [
      { key: "id", label: "채널 식별자", required: true, hint: "영문 소문자, 짧게" },
      { key: "name", label: "채널 이름", required: true },
      { key: "displayName.ko", label: "한글 표시명", required: true },
      { key: "displayName.en", label: "영문 표시명", required: true },
      { key: "displayName.ja", label: "일본어 표시명" },
      { key: "tone", label: "톤 가이드 (영문, AI 프롬프트용)", required: true, type: "textarea" },
      { key: "toneKo", label: "톤 가이드 (한글)", type: "textarea" },
      { key: "recommendedFields", label: "권장 폼 필드", type: "csv", hint: "쉼표 구분: templateName, header, body, buttonText" },
      { key: "templatePrefix", label: "템플릿 접두어", required: true, hint: "2~3글자 예: wa, rcs" },
      { key: "defaultObjective", label: "기본 목적", hint: "test_drive / owner_engagement / rich_promotion / awareness" },
      { key: "maxBodyLength", label: "본문 최대 글자 수", type: "number" },
      { key: "maxButtonLength", label: "버튼 최대 글자 수", type: "number" },
    ],
    columns: [
      { key: "displayName.ko", label: "이름" },
      { key: "id", label: "ID" },
      { key: "templatePrefix", label: "접두어" },
      { key: "defaultObjective", label: "목적" },
      { key: "toneKo", label: "톤" },
    ],
  },
  {
    id: "products",
    label: "🚗 차종",
    subtitle: "캠페인 대상 차종/모델",
    fields: [
      { key: "id", label: "차종 식별자", required: true, hint: "영문 소문자+숫자" },
      { key: "name", label: "정식 명칭", required: true },
      { key: "displayName.ko", label: "한글 표시명", required: true },
      { key: "displayName.en", label: "영문 표시명", required: true },
      { key: "displayName.ja", label: "일본어 표시명 (카타카나)" },
      { key: "aliases", label: "사용자 표기 별칭", type: "csv", required: true, hint: "쉼표 구분, 오타 포함 (그랜저, 그렌저)" },
      { key: "category", label: "카테고리", required: true, hint: "SUV / Sedan / EV / FCEV / Hatchback" },
      { key: "powertrain", label: "파워트레인", type: "csv", required: true, hint: "gasoline, hybrid, phev, electric, hydrogen" },
      { key: "regions", label: "판매 지역", type: "csv", required: true, hint: "KR, US, EU" },
    ],
    columns: [
      { key: "displayName.ko", label: "한글명" },
      { key: "id", label: "ID" },
      { key: "category", label: "카테고리" },
      { key: "powertrain", label: "파워트레인" },
      { key: "regions", label: "판매 지역" },
    ],
  },
  {
    id: "regions",
    label: "🌏 지역",
    subtitle: "지역/법인 매핑",
    fields: [
      { key: "id", label: "지역 코드", required: true, hint: "대문자 2~6글자" },
      { key: "displayName.ko", label: "한글명" },
      { key: "displayName.en", label: "영문명" },
      { key: "displayName.ja", label: "일본어명" },
      { key: "countries", label: "포함 국가 (ISO)", type: "csv", required: true, hint: "KR, DE, FR" },
      { key: "timezones", label: "타임존", type: "csv", hint: "asia/seoul" },
      { key: "languages", label: "사용 언어", type: "csv", hint: "ko, en" },
      { key: "defaultLanguage", label: "기본 응답 언어", required: true },
      { key: "isFallback", label: "Fallback 여부", type: "boolean" },
    ],
    columns: [
      { key: "id", label: "코드" },
      { key: "displayName.ko", label: "이름" },
      { key: "countries", label: "국가" },
      { key: "defaultLanguage", label: "기본 언어" },
    ],
  },
  {
    id: "seasons",
    label: "🕒 시즌",
    subtitle: "월별 시즌 매핑",
    fields: [
      { key: "id", label: "시즌 ID", required: true, hint: "spring / summer / autumn / winter" },
      { key: "displayName.ko", label: "한글명" },
      { key: "displayName.en", label: "영문명" },
      { key: "months", label: "해당 월", type: "csv", required: true, hint: "예: 6,7,8" },
      { key: "keywords", label: "연상 키워드", type: "csv" },
    ],
    columns: [
      { key: "id", label: "시즌" },
      { key: "displayName.ko", label: "한글" },
      { key: "months", label: "월" },
      { key: "keywords", label: "키워드" },
    ],
  },
  {
    id: "themes",
    label: "🎨 캠페인 테마",
    subtitle: "채널×시즌 조합 캠페인 방향",
    fields: [
      { key: "id", label: "테마 ID", required: true, hint: "wa_summer" },
      { key: "channel", label: "채널 ID", required: true, hint: "POLICY 1 채널 참조" },
      { key: "season", label: "시즌", required: true, hint: "spring / summer / autumn / winter / *" },
      { key: "objective", label: "캠페인 목적", required: true, hint: "test_drive / owner_engagement / rich_promotion / awareness" },
      { key: "themeKo", label: "테마 문장 (한글)", required: true, type: "textarea", hint: "{product} 자리표시자 사용" },
      { key: "themeEn", label: "테마 문장 (영문)", required: true, type: "textarea" },
      { key: "personaHint", label: "페르소나 힌트", type: "textarea" },
    ],
    columns: [
      { key: "id", label: "ID" },
      { key: "channel", label: "채널" },
      { key: "season", label: "시즌" },
      { key: "objective", label: "목적" },
      { key: "themeKo", label: "테마" },
    ],
  },
  {
    id: "personas",
    label: "🎭 페르소나 라이브러리",
    subtitle: "재사용 페르소나",
    fields: [
      { key: "id", label: "페르소나 ID", required: true },
      { key: "displayName", label: "표시 이름", required: true },
      { key: "label", label: "한 줄 라벨", required: true },
      { key: "shortSummary", label: "요약 (2~3문장)", type: "textarea", required: true },
      { key: "ageRange", label: "연령대", hint: "예: 35-42" },
      { key: "lifeStage", label: "라이프스테이지" },
      { key: "motivation", label: "구매 동기", type: "textarea", required: true },
      { key: "barrier", label: "구매 장벽", type: "textarea", required: true },
      { key: "preferredValue", label: "선호 가치", hint: "안전 / 실용 / 프리미엄" },
      { key: "messageAngle", label: "메시지 각도", type: "textarea", required: true },
      { key: "recommendedCta", label: "추천 CTA", required: true },
      { key: "region", label: "어울리는 지역" },
      { key: "product", label: "어울리는 차종" },
      { key: "channel", label: "어울리는 채널" },
    ],
    columns: [
      { key: "displayName", label: "이름" },
      { key: "label", label: "라벨" },
      { key: "region", label: "지역" },
      { key: "product", label: "차종" },
      { key: "channel", label: "채널" },
    ],
  },
  {
    id: "name-pools",
    label: "👥 이름 풀",
    subtitle: "지역별 페르소나 이름",
    mode: "object",
    fields: [
      { key: "id", label: "지역 코드", required: true, hint: "KR, JP, US, EU, IN" },
      { key: "displayName.ko", label: "한글 지역명" },
      { key: "displayName.en", label: "영문 지역명" },
      { key: "names", label: "이름 목록 (8~10개)", type: "csv", required: true, hint: "쉼표 구분" },
    ],
    columns: [
      { key: "id", label: "지역" },
      { key: "displayName.ko", label: "한글명" },
      { key: "names", label: "이름 (8~10)" },
    ],
  },
  {
    id: "intents",
    label: "🗣️ 인텐트 키워드",
    subtitle: "자연어 → 기능 매핑",
    mode: "object",
    fields: [
      { key: "id", label: "인텐트 ID", required: true },
      { key: "displayName.ko", label: "한글 명칭" },
      { key: "displayName.en", label: "영문 명칭" },
      { key: "keywords", label: "트리거 키워드", type: "csv", required: true, hint: "5개 이상 권장" },
    ],
    columns: [
      { key: "id", label: "ID" },
      { key: "displayName.ko", label: "한글 명칭" },
      { key: "keywords", label: "키워드" },
    ],
  },
  {
    id: "brand-guidelines",
    label: "📋 브랜드 가이드라인",
    subtitle: "발송 메시지 브랜드 가이드라인 (법인별 세팅 · 메시지 작성 시 준수)",
    fields: [
      { key: "region", label: "법인/지역 코드", required: true, hint: "global / KR / US / EU 등 (지역 코드와 일치)" },
      { key: "label", label: "표시 이름", required: true, hint: "예: United States (Hyundai Motor America)" },
      { key: "brandNaming", label: "브랜드/제품 표기 규칙", type: "textarea", hint: "브랜드명·차종명 정확 표기 규칙" },
      { key: "mustInclude", label: "필수 포함 항목", type: "csv", hint: "쉼표 구분: 브랜드명 1회, CTA 1개, 수신거부 안내 등" },
      { key: "dos", label: "권장 사항 (Do)", type: "csv", hint: "쉼표 구분" },
      { key: "donts", label: "금지 사항 (Don't)", type: "csv", hint: "쉼표 구분: 과장표현, 경쟁사 언급 등" },
      { key: "bannedWords", label: "금칙어", type: "csv", hint: "쉼표 구분: 절대 사용 금지 단어" },
      { key: "notes", label: "비고 / 규제 노트", type: "textarea", hint: "법적 고지, 규제 준수 사항 등" },
    ],
    columns: [
      { key: "region", label: "법인" },
      { key: "label", label: "표시 이름" },
      { key: "brandNaming", label: "표기 규칙" },
      { key: "bannedWords", label: "금칙어" },
    ],
  },
];

createApp({
  setup() {
    const activeTab = ref("channels");
    const items = ref([]);
    const isLoading = ref(false);
    const meta = ref(null);
    const search = ref("");
    const showModal = ref(false);
    const editingItem = ref(null);
    const isCreating = ref(false);
    const toast = ref(null);
    const version = ref("");

    const activeCategory = computed(() =>
      CATEGORIES.find((c) => c.id === activeTab.value)
    );

    const filteredItems = computed(() => {
      if (!search.value.trim()) return items.value;
      const q = search.value.toLowerCase();
      return items.value.filter((it) =>
        JSON.stringify(it).toLowerCase().includes(q)
      );
    });

    /* ------- API ------- */

    async function api(method, url, body) {
      const opts = { method, headers: { "Content-Type": "application/json" } };
      if (body) opts.body = JSON.stringify(body);
      const res = await fetch(url, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      return data;
    }

    async function loadMeta() {
      try {
        const data = await api("GET", "/api/settings/meta");
        meta.value = data.meta;
      } catch (err) {
        showToast("메타 로드 실패: " + err.message, "error");
      }
    }

    async function loadItems() {
      isLoading.value = true;
      try {
        const data = await api("GET", `/api/settings/${activeTab.value}`);
        items.value = data.items || [];
        version.value = data.version || "";
      } catch (err) {
        showToast("불러오기 실패: " + err.message, "error");
        items.value = [];
      } finally {
        isLoading.value = false;
      }
    }

    /* ------- 모달 & CRUD ------- */

    function openCreate() {
      const cat = activeCategory.value;
      const empty = {};
      cat.fields.forEach((f) => {
        if (f.type === "csv") empty[f.key] = "";
        else if (f.type === "number") empty[f.key] = "";
        else if (f.type === "boolean") empty[f.key] = false;
        else empty[f.key] = "";
      });
      empty.enabled = true;
      editingItem.value = empty;
      isCreating.value = true;
      showModal.value = true;
    }

    function openEdit(item) {
      editingItem.value = deepClone(item);
      isCreating.value = false;
      showModal.value = true;
    }

    function closeModal() {
      showModal.value = false;
      editingItem.value = null;
    }

    async function save() {
      const cat = activeCategory.value;
      const payload = buildPayload(editingItem.value, cat);

      // 필수 필드 체크
      for (const f of cat.fields) {
        if (f.required) {
          const v = getNested(payload, f.key);
          if (v === "" || v === null || v === undefined) {
            showToast(`필수 항목 누락: ${f.label}`, "error");
            return;
          }
        }
      }

      try {
        if (isCreating.value) {
          await api("POST", `/api/settings/${activeTab.value}`, payload);
          showToast("추가 완료", "success");
        } else {
          const id = getNested(editingItem.value, "id");
          await api("PUT", `/api/settings/${activeTab.value}/${id}`, payload);
          showToast("수정 완료", "success");
        }
        closeModal();
        await loadItems();
      } catch (err) {
        showToast("저장 실패: " + err.message, "error");
      }
    }

    async function toggleEnabled(item) {
      try {
        const nextEnabled = !(item.enabled !== false);
        await api("PUT", `/api/settings/${activeTab.value}/${item.id}`, {
          enabled: nextEnabled,
        });
        showToast(nextEnabled ? "활성화" : "비활성화 완료", "success");
        await loadItems();
      } catch (err) {
        showToast("변경 실패: " + err.message, "error");
      }
    }

    async function removeItem(item) {
      if (!confirm(`정말 삭제하시겠습니까?\n\nID: ${item.id}\n\n(비활성화만 됩니다. 완전 삭제는 개발자 문의)`)) return;
      try {
        await api("DELETE", `/api/settings/${activeTab.value}/${item.id}`);
        showToast("삭제(비활성화) 완료", "success");
        await loadItems();
      } catch (err) {
        showToast("삭제 실패: " + err.message, "error");
      }
    }

    async function reloadPolicies() {
      try {
        const data = await api("POST", "/api/settings/reload");
        showToast("정책 hot-reload 완료", "success");
        meta.value = data.meta;
        await loadItems();
      } catch (err) {
        showToast("Reload 실패: " + err.message, "error");
      }
    }

    /* ------- 유틸 ------- */

    function deepClone(o) {
      return JSON.parse(JSON.stringify(o));
    }

    function getNested(obj, keyPath) {
      if (!obj) return undefined;
      return keyPath.split(".").reduce((acc, k) => (acc == null ? acc : acc[k]), obj);
    }

    function setNested(obj, keyPath, value) {
      const parts = keyPath.split(".");
      let cur = obj;
      for (let i = 0; i < parts.length - 1; i++) {
        if (typeof cur[parts[i]] !== "object" || cur[parts[i]] === null) {
          cur[parts[i]] = {};
        }
        cur = cur[parts[i]];
      }
      cur[parts[parts.length - 1]] = value;
    }

    function buildPayload(rawItem, cat) {
      const payload = { enabled: rawItem.enabled !== false };

      cat.fields.forEach((f) => {
        let v = getNested(rawItem, f.key);
        if (f.type === "csv") {
          if (typeof v === "string") {
            v = v.split(",").map((s) => s.trim()).filter(Boolean);
          } else if (!Array.isArray(v)) v = [];
        } else if (f.type === "number") {
          v = v === "" || v == null ? undefined : Number(v);
        } else if (f.type === "boolean") {
          v = !!v;
        }
        if (v !== undefined) setNested(payload, f.key, v);
      });

      return payload;
    }

    function displayValue(item, keyPath) {
      const v = getNested(item, keyPath);
      if (Array.isArray(v)) return v.join(", ");
      if (typeof v === "object" && v !== null) return JSON.stringify(v);
      if (v === true) return "✅";
      if (v === false) return "❌";
      return v ?? "-";
    }

    function inputValue(item, field) {
      const v = getNested(item, field.key);
      if (field.type === "csv") {
        if (Array.isArray(v)) return v.join(", ");
        return v || "";
      }
      if (field.type === "number") {
        return v ?? "";
      }
      return v ?? "";
    }

    function updateField(field, event) {
      const target = event.target;
      let val;
      if (field.type === "boolean") val = target.checked;
      else if (field.type === "number") val = target.value === "" ? "" : Number(target.value);
      else val = target.value;
      setNested(editingItem.value, field.key, val);
    }

    function switchTab(tabId) {
      if (activeTab.value === tabId) return;
      activeTab.value = tabId;
      search.value = "";
      loadItems();
    }

    function showToast(msg, type = "info") {
      toast.value = { msg, type };
      setTimeout(() => {
        toast.value = null;
      }, 3000);
    }

    /* ------- Init ------- */
    onMounted(async () => {
      await loadMeta();
      await loadItems();
    });

    return {
      CATEGORIES,
      activeTab,
      activeCategory,
      items,
      filteredItems,
      isLoading,
      meta,
      search,
      showModal,
      editingItem,
      isCreating,
      toast,
      version,
      switchTab,
      openCreate,
      openEdit,
      closeModal,
      save,
      toggleEnabled,
      removeItem,
      reloadPolicies,
      loadItems,
      displayValue,
      inputValue,
      updateField,
      getNested,
    };
  },

  template: `
    <header class="top">
      <h1>⚙️ AI Panel · Settings <span class="badge">v1.3</span></h1>
      <div class="badges">
        <span class="badge status-ok" v-if="meta">Policies loaded</span>
        <span class="badge status-err" v-else>Loading…</span>
        <button class="btn secondary" @click="reloadPolicies" title="정책 파일 다시 읽기">🔄 Reload</button>
        <a class="btn secondary" href="/sidepanel/" target="_top">← 채팅으로</a>
      </div>
    </header>

    <nav class="tabs">
      <button
        v-for="cat in CATEGORIES"
        :key="cat.id"
        :class="{ active: activeTab === cat.id }"
        @click="switchTab(cat.id)">
        {{ cat.label }}
        <span class="count" v-if="activeTab === cat.id && items.length">{{ items.length }}</span>
      </button>
    </nav>

    <main class="content">
      <div v-if="activeCategory" class="section-header">
        <div class="section-title">
          <h2>{{ activeCategory.label }}</h2>
          <div class="subtitle">{{ activeCategory.subtitle }} <span v-if="version" class="chip gray">파일 버전 {{ version }}</span></div>
        </div>
        <div style="display: flex; gap: 8px; align-items: center;">
          <input type="text" class="search-box" v-model="search" placeholder="검색…" />
          <button class="btn" @click="openCreate">+ 추가</button>
        </div>
      </div>

      <div class="help-note" v-if="activeCategory">
        💡 <strong>변경 사항은 즉시 반영</strong>됩니다. 정책 파일이 hot-reload되어 다음 채팅부터 새 값으로 동작합니다.
      </div>

      <div v-if="isLoading" style="padding: 40px; text-align: center;">
        <span class="loading"></span> 불러오는 중…
      </div>

      <div v-else-if="!items.length" class="empty-state">
        <p>아직 등록된 항목이 없습니다.</p>
        <button class="btn" @click="openCreate">+ 첫 항목 추가</button>
      </div>

      <table v-else class="data-table">
        <thead>
          <tr>
            <th v-for="col in activeCategory.columns" :key="col.key">{{ col.label }}</th>
            <th style="text-align: right;">작업</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in filteredItems"
            :key="item.id"
            :class="{ 'disabled-row': item.enabled === false }">
            <td v-for="col in activeCategory.columns" :key="col.key">
              {{ displayValue(item, col.key) }}
            </td>
            <td class="actions-cell">
              <button class="btn small secondary" @click="toggleEnabled(item)" style="background: #eef2f7; color: #002c5f;">
                {{ item.enabled === false ? '활성화' : '비활성' }}
              </button>
              <button class="btn small" @click="openEdit(item)">편집</button>
              <button class="btn small danger" @click="removeItem(item)">삭제</button>
            </td>
          </tr>
        </tbody>
      </table>
    </main>

    <!-- Edit / Create Modal -->
    <div v-if="showModal" class="modal-backdrop" @click.self="closeModal">
      <div class="modal">
        <div class="modal-header">
          <h3>
            <span v-if="isCreating">+ {{ activeCategory.label }} 추가</span>
            <span v-else>{{ activeCategory.label }} 편집</span>
          </h3>
          <button class="modal-close" @click="closeModal">×</button>
        </div>
        <div class="modal-body">
          <div class="field" v-for="f in activeCategory.fields" :key="f.key">
            <label>
              {{ f.label }}
              <span class="req" v-if="f.required">*</span>
              <span class="hint" v-if="f.hint">{{ f.hint }}</span>
            </label>

            <textarea
              v-if="f.type === 'textarea'"
              :value="inputValue(editingItem, f)"
              @input="updateField(f, $event)"></textarea>

            <input
              v-else-if="f.type === 'number'"
              type="number"
              :value="inputValue(editingItem, f)"
              @input="updateField(f, $event)" />

            <label v-else-if="f.type === 'boolean'" style="display: flex; align-items: center; gap: 8px;">
              <input
                type="checkbox"
                :checked="!!getNested(editingItem, f.key)"
                @change="updateField(f, $event)"
                style="width: auto;" />
              <span>{{ f.label }} 켜기</span>
            </label>

            <input
              v-else
              type="text"
              :value="inputValue(editingItem, f)"
              @input="updateField(f, $event)" />
          </div>

          <div class="field">
            <label style="display: flex; align-items: center; gap: 8px;">
              <input
                type="checkbox"
                :checked="editingItem.enabled !== false"
                @change="editingItem.enabled = $event.target.checked"
                style="width: auto;" />
              <span>활성 상태</span>
            </label>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn secondary" @click="closeModal" style="background: #eef2f7; color: #002c5f;">취소</button>
          <button class="btn" @click="save">저장</button>
        </div>
      </div>
    </div>

    <!-- Toast -->
    <div v-if="toast" class="toast" :class="toast.type">{{ toast.msg }}</div>
  `,
}).mount("#app");
