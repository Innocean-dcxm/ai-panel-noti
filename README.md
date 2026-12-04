# AI Panel — Connex Messaging Standard Automotive Marketing Copilot

현지 법인 마케터가 **LLM 채팅만으로** 오토모티브 캠페인 자산(페르소나·마케팅 문구·비주얼)을 생성/저장/조회/수정/사용할 수 있는 코파일럿.

## 스택
- **Backend**: Node.js / Express / AWS Bedrock (Claude 3.5 Sonnet)
- **Frontend**: Vue 3 (CDN) / WhatsApp Template Host + Side Panel iframe
- **Store**: Redis (session) / SQLite (permanent) / JSON (policies)
- **MCP**: 이미지 생성 (Nano Banana / Gemini)

## 디렉토리
```
api/
├── server.js
├── lib/                # 유틸: mcp-client, session-store, customer-db, audience-splitter
└── data/
    ├── policies/       # 마케터 CRUD 대상 정책 (9종)
    ├── customer/       # 고객 마스터 (SQLite)
    ├── gcp/            # GCP 캠페인 카탈로그
    ├── infobip/        # Infobip 채널 스펙
    └── ui/             # UI 가이드라인
sidepanel/              # AI 대화창 (iframe)
whatsapp-template/      # 좌측 폼 UI (호스트)
```

## 정책 파일 (v1.1)
9개 JSON 파일로 관리:
1. `channels.json` - 채널 정책
2. `products.json` - 차종 카탈로그
3. `regions.json` - 지역 매핑
4. `seasons.json` - 시즌 정책
5. `persona-name-pools.json` - 지역별 페르소나 이름
6. `intent-keywords.json` - 인텐트 감지 키워드
7. `campaign-themes.json` - 시즌×채널×차종 캠페인 테마
8. `template-naming.json` - 템플릿 네이밍 규칙
9. `personas-library.json` - 저장된 페르소나 라이브러리

자세한 정책은 `기획관련/AI_기획안/AI_Panel_기획자_정책_가이드_v1.1.html` 참조.

## 서버
- **URL**: https://ai-panel-noti.inno-axon.com (Basic Auth)
- **호스트**: AWS EC2 (ap-northeast-2) 3.37.24.163
- **경로**: `/home/ec2-user/inno-axon/ai-panel-noti/`
- **API 포트**: 3302 (nginx proxy_pass)
