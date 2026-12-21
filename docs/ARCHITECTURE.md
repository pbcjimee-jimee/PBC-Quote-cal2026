# ARCHITECTURE.md — 시스템 아키텍처

> PBC 견적 계산기 시스템 구조·데이터 흐름·성능 목표.
> DB 스키마: `docs/DB-SCHEMA.md`. 모듈 디렉토리 구조: `docs/CODING-STYLE.md` "파일 구조".
> 보안 모델: `docs/SECURITY.md`. 환경 변수·배포: `docs/DEPLOY.md`.

---

## 시스템 개요

페인팅 회사 PBC가 견적을 만드는 작업(Excel 2개 + Jobber 멀티태스킹)을 **한 페이지 웹앱**으로 통합한 사내 도구.

### 사용자

- Primary: PBC 견적 담당 관리자 2명
- 환경: 사무실/원격, 노트북·데스크톱 (모바일 우선 아님)

### 단계별 출시

| 버전 | 범위 |
|---|---|
| **v1.0** (현재) | Supabase Auth, 페인트 DB + CSV import, 페인트 검색, 5가지 공식 계산기(GST 10% 포함), 견적 저장·검색·수정·삭제, Interior/Exterior/Roof 작업 영역, **옵션(add-on) 견적**, settings UI, Product / Service catalog/template, internal memos, price revision history, **Jobber OAuth fetch + controlled write-back(Product / Service line items only)**, Vercel 배포. |
| **v1.1** | Roof min/max 공식 선택값 저장, local draft 민감 fetch 결과 저장 방지/7일 만료, Jobber sync preview/retry, 과거 견적 복제(Duplicate), Jobber snapshot 수동 refresh/변경 감지, Jobber option line preview/manual import 기능은 repo 구현 완료. 운영 환경은 Supabase `0019_add_roof_formula_selections.sql`, `0020_add_jobber_snapshot_refresh_metadata.sql`, `20260705221912_tighten_pricing_margin_checks.sql`, `20260707003130_add_quote_version_and_save_rpcs.sql` 적용/검증 완료, 코드/마이그레이션 변경 이력은 Git으로 보존한다. |
| **v1.5** | Settings 운영량 확인 후 필요한 경우에만 독립 `/products` 관리 페이지를 재검토한다. Supabase 실제 데이터 백업은 별도 운영 결정으로 남겨둔다. material 가격은 소비자가 기준을 유지한다. |
| **v2** | 자동 견적가 추산 (ML), 분석 대시보드. |

---

## 기술 스택

| 레이어 | 기술 | 이유 |
|---|---|---|
| Frontend | Next.js 16 (App Router) + TypeScript | 표준, Supabase·Vercel과 마찰 적음 |
| Styling | Tailwind CSS 4 + shadcn/ui | 빠른 UI, 일관성 |
| Backend | Next.js Server Actions | 폼·CRUD 표준 패턴 |
| External API | Route Handlers (`app/api/`) | Jobber OAuth callback, quote fetch, Product / Service search, controlled quote write-back |
| DB | Supabase (Postgres 16+) | RLS 내장, Auth 일체형 |
| Auth | Supabase Auth (이메일/비밀번호) | 표준, 동료 초대 용이 |
| 외부 연동 | Jobber GraphQL API (OAuth 2.0, controlled write-back) | quote fetch와 같은 quote의 공개 Product / Service line item write-back |
| 금액 계산 | `decimal.js` | 부동소수점 오차 회피 |
| 입력 검증 | `zod` | Server Actions 표준 |
| 테스트 | Vitest (단위), Playwright (E2E, v1.1) | Next.js 표준 |
| 배포 | Vercel | GitHub push 자동 배포 |

---

## 데이터 흐름

### v1.0 데이터 흐름

```
┌──────────────────┐
│   브라우저       │
│  /quotes/new     │
│  /quotes/[id]    │
└──┬───────────┬───┘
   │           │
   │ Server    │ Jobber Quote ID fetch 또는 Save & Sync 시
   │ Action    │ → GET /api/jobber/quote/[id]
   │ / Route   │ → POST approved Jobber quote write-back
   ▼           ▼
┌────────────────────────────┐
│   Server (Next.js)         │
│  - Zod 검증                 │
│  - Supabase Server Action   │
│  - lib/jobber/* (토큰 갱신) │
└──┬─────────────────────┬───┘
   │                     │
   ▼                     ▼
┌────────────────┐   ┌──────────────────┐
│   Supabase     │   │   Jobber API     │
│  - products    │   │  GraphQL read    │
│  - quotes      │   └──────────────────┘
│  - quote_items │
│  - quote_areas │
│  - quote_options
│  - quote_option_items
│  - jobber_quote_lines
│  - product_services
│  - quote_line_templates
│  - quote_line_template_items
│  - warehouse_inventory
│  - quote_memos (app-only internal notes)
│  - quote_price_revisions
│  - pricing_settings (singleton)
│  - jobber_tokens (shared company connection, owner row encrypted)
└────────────────┘

한 페이지 작업 흐름:
1. /quotes/new 진입 → 고객/Jobber 정보 입력 (왼쪽 패널)
   - Jobber Quote ID 입력 시 GraphQL fetch → quotes.jobber_snapshot 캐시
2. Jobber Product / Service editor 작성
   - Add Line Item: 개별 가격 line item
   - Add Text: 일반 설명용 line item
   - Template 선택: Settings에 저장한 공개 line/text 묶음을 현재 quote rows에 복사
   - Jobber option import: 보수적으로 감지한 Jobber option 후보를 preview로 확인한 뒤 사용자가 선택한 항목만 PBC 옵션 state로 복사
   - Build Option Set, 사진, notes 제외
3. 페인트 검색 → 내부 material 추가, 영역(area) 선택, 라인별 인부수·작업일수 입력
4. → 5가지 공식 **클라이언트 사이드 실시간 계산** (서버 왕복 없음)
5. min/max 선택 → subtotal → final_total (× 1.10 GST)
6. 옵션(add-on) 견적 추가/편집 → 자체 final_total (메인에 합산 안 함)
7. Internal memos 작성/편집 → `quote_memos`에만 저장, Jobber fetch/write-back 제외
8. [Save quote] → Server Action → 영속 quote wrapper RPC(`sync_requested=false`) → DB만 저장, 새 견적은 저장 후 `/quotes/{id}`로 이동
   [Save & Sync to Jobber] → client preflight → 라인 변경·삭제·합계 확인 대화상자 → 같은 wrapper RPC(`sync_requested=true`) → quote/version의 불변 operation snapshot enqueue → `after()`가 best-effort로 executor 시작. Jobber 연결 대상이 없거나 Job에서 불러온 견적이면 sync 버튼 비활성
9. Quote detail에서 [Refresh from Jobber] → 최신 Jobber snapshot 저장, 마지막 refresh 시간 표시, 이전 snapshot과 다른 경우 변경 요약 알림
```

> 원칙: material 가격과 내부 계산 데이터는 우리 DB에만 저장한다. Jobber에는 사용자가 공개용으로 작성한 Product / Service line item만 저장한다.
> 2026-06-26 사용자 결정: material 가격은 일반 소비자가 기준으로 계산한다. 별도 실제 원가/판매가 분리와 추가 가격작성 정보 패널은 도입하지 않는다.
> Internal quote memos are also app-only data. They are stored in `quote_memos` and never synced to Jobber notes or line items.
> Jobber OAuth is a shared company-level connection for allowed app users. The app uses the latest `jobber_tokens` row globally; `jobber_tokens.user_id` identifies the user who connected or reconnected Jobber, and refresh writes back to that owner row. Tokens are encrypted with `lib/jobber/token-encryption.ts`.

- Main-Materials-to-Option copy transforms the current `materials` state into ordinary `QuoteOptionItem` rows with fresh identities. Custom rows copy entirely in client state. Linked rows first use an authenticated exact-ID batch Server Action to align only their hidden calculation price with the same current trusted RRP basis enforced by quote save; lookup failure appends nothing. Quote save revalidates the product price and remains authoritative if the catalog changes after copy. Existing draft and quote option persistence handles the result, while Product / Service lines, DB schema, save RPC, RLS, and Jobber write-back paths remain unchanged.

- New/Edit Quote route loaders isolate dependency failures with `Promise.allSettled`. Pricing settings and Areas are required: either failure returns `QuoteLoadError` without mounting the calculation/save form. `router.refresh()` retries the read-only load; generic UI messages do not expose database errors. Template failure is non-blocking, and successful Edit continues to use the saved pricing snapshot. Quote load failures remain retryable rather than being reported as missing records.

### Jobber durable write-back 경계

- read query와 write mutation client를 분리한다.
- write mutation은 확정된 quote line item update mutation만 allowlist한다.
- UI/Server Action에서 raw GraphQL 문서를 전달하지 않는다.
- 일반 저장과 Jobber 동기화 저장은 UI에서 분리한다. `Save & Sync to Jobber`는 변경·삭제·합계 확인 후 실행하며, Job에서 불러온 견적은 서버에서도 동기화를 거부한다.
- local quote 저장과 operation enqueue는 하나의 DB transaction이다. operation은 저장된 customer-visible line/deletion intent만 스냅샷하고 자재·원가·토큰·raw error를 포함하지 않는다.
- `after()`는 queue가 아니라 실행 kick이다. callback이 유실되어도 queued operation은 DB에 남고 안전한 Retry로 다시 시작할 수 있다.
- executor는 5분 lease의 단일 claim과 mutation별 `sending`/`applied` journal을 사용한다. 외부 mutation이 시작된 후의 오류·응답 유실·lease 만료는 재전송하지 않고 `reconciliation_required`로 차단한다.
- 상태 조회는 claim을 하지 않는다. 만료된 running operation을 lifecycle lock 아래 재대조 필요로 분류하며, 기록된 completion·known ID를 보존하고 claim token은 반환하지 않는다.
- `Check Jobber`는 existing operation을 read-only로 검증하며 새 operation/mutation을 만들지 않는다. 완전한 completion 기록과 동일 quote/version이 확인된 경우에만 DB 성공 반영을 완료한다.
- priced/text kind가 기존 Jobber 항목과 다르면 mutation 전에 `line_kind_mismatch`로 중단하고, 자동 삭제·재생성 대신 유형을 맞춘 후 Retry하도록 안내한다.
- 저장 전에는 PBC subtotal, Jobber public line total, 차이를 보여주는 sync preview를 제공한다.
- quote detail의 Retry 권한은 cached `quotes.jobber_sync_status` 값이 아니라 operation status와 quote identity/version으로만 결정한다. 상태/action transport 실패나 quote 전환 중 stale 응답은 버튼을 숨기고 fail-closed한다.
- Jobber snapshot refresh는 write-back sync와 별도 상태다. `jobber_snapshot_refreshed_at`은 마지막 Jobber fetch/cache 갱신 시간이고, `jobber_last_synced_at`은 write-back 성공 시간이다.
- Refresh 기반 변경 감지는 고객/주소/work type/customer type/Product-Service line/Jobber total의 compact summary만 저장한다.
- Jobber option import는 preview/manual confirm 방식이며 자동 DB 저장을 하지 않는다. 사용자가 import한 후보는 기존 quote save/update 경로로만 `quote_options`에 저장된다.

### Job Expenses 상세 Estimate labour 및 Estimate profit 경계

- 상세 진입에 완성된 labour estimate가 없거나 사용자가 상세 `Refresh`를 누르면, 서버가 expense detail과 job visit 담당자 목록을 병렬로 read-only 조회한다. supervisor는 이 조회 전에 live Jobber 배정 권한을 다시 확인한다.
- 집계는 job 전체의 고유 `(visit ID, assigned user ID)` 쌍이다. 동일 작업자가 다른 visit에 배정되면 각각 세고 같은 visit의 중복 user ID는 한 번만 센다. 정규화한 정확한 이름 `connor`·`admin`은 제외하고 `decimal.js`로 AUD 450를 곱한다.
- visit query는 중첩 `assignedUsers(first: 100)`의 Jobber query cost를 고려해 전용 page size 10을 사용한다. 모든 visit page를 읽고, 한 visit의 assignedUsers가 100명을 넘어 다음 page가 있으면 일부 합계를 노출하지 않고 refresh 전체를 실패시킨다.
- Supabase snapshot에는 파생값 `assignmentCount`·`ratePerAssignment`·`total`만 저장한다. 원본 담당자 이름/ID 목록은 저장·로그·브라우저 전송하지 않는다. 기존 JSONB는 `labourEstimate: null`로 읽고 상세 첫 진입에서 한 번 backfill한다.
- `/jobs` 목록 조회와 목록 `Refresh`에는 담당자 상세 query를 추가하지 않는다. 기존 labour estimate가 있으면 보존하므로 월간 달력 로딩 성능은 바뀌지 않는다.
- Estimate labour는 표시용이며 expense total·profit·profit % 계산과 Jobber expense/write-back payload를 변경하지 않는다.
- Estimate profit은 상세 UI가 기존 snapshot의 `financialSummary.revenue`와 `labourEstimate.total`을 순수 Decimal 함수에 전달해 `revenue - labour`와 revenue 기준 이익률을 즉시 파생한다. 별도 snapshot 필드를 저장하지 않으므로 labour Refresh와 같은 렌더에서 자동 갱신되며 기존 expense 기반 Profit과 progress bar를 변경하지 않는다.

---

## 성능 목표

| 동작 | 목표 |
|---|---|
| 페이지 이동 클릭 피드백 | <200ms, 고정 progress 표시 |
| 견적 작성 화면 진입 (`/quotes/new`) | <500ms |
| 페인트 검색 (한 키 입력) | <200ms, debounce 200ms |
| Product / Service item name 추천 | 초기 server render를 막지 않고 active catalog 최대 300개를 client mount 후 준비; local hit는 즉시 표시+180ms 서버 정합화, local miss는 75ms fallback, 동일 query 요청 재사용, 병합 dropdown 최대 300개 |
| 5가지 공식 계산 | <10ms (클라이언트 사이드) |
| 견적 저장 | <500ms |
| 견적 목록 페이지 | <500ms, 현재 최신 100건 제한. 전체 페이지네이션은 후속 |
| Settings 초기 화면 | Labour Rates 필수 데이터만 로드, 비활성 탭 데이터는 첫 진입 시 로드 |
| 견적 상세 사용자 표시 | 현재 인증 profile을 재사용하고 나머지 작성자는 active `user_profiles`에서 한 번에 조회한다. 여기서도 해결되지 않은 bounded legacy ID만 Auth Admin으로 조회한다. |
| 홈 화면 앱 시작 피드백 | 루트 loading UI를 route stream에서 즉시 표시하며 인증 사용자 데이터는 포함하지 않음 |
| 연결된 supervisor Jobs 목록 | 공식 팀 사용자 검증과 월간 배정 job 조회를 병렬 시작하되 검증 성공 후에만 결과 사용 |
| Job Expenses 상세 labour 갱신 | 권한 확인 후 expense와 assignment visit을 병렬 조회하고 둘 다 성공한 경우에만 snapshot 교체 |

인증된 앱 내부 링크는 viewport 자동 prefetch를 사용하지 않는다. 링크 hover·focus·touch intent가 있을 때만 대상 route를 한 번 prefetch하여 Overview의 다수 quote row와 sidebar route가 실제 클릭 요청과 경쟁하지 않게 한다. 이 정책은 앱 route 이동에만 적용하며 Jobber fetch API, snapshot refresh, Save & Sync 호출에는 적용하지 않는다.

Jobs의 speculative 월간 조회는 저장된 Jobber 사용자 ID가 있을 때만 수행한다. 공식 supervisor allowlist와 live team-name 검증이 동일 ID를 확인한 경우에만 조회 결과를 재사용한다. 저장 ID가 stale이거나 이름이 일치하지 않으면 speculative 결과는 폐기하고, unique name match로 교정된 ID는 새로 조회한다. 이 최적화는 authorization gate를 완화하지 않는다.

### 2026-08-13 app performance optimization branch

- Vercel Function은 Supabase Sydney region과 가까운 `syd1`을 사용하며 PWA는 `/jobs`에서 직접 시작한다. `/`의 일반 브라우저 role redirect는 유지한다.
- 보호 route는 매 요청 `auth.getUser()`와 active `user_profiles`를 계속 확인한다. `getClaims()`는 session revocation/expiry 운영 정책 승인이 필요한 후속이며 이 branch에는 포함하지 않는다.
- Quote detail은 mapper가 소비하는 explicit relation columns만 읽고, 현재 profile 외 revision 사용자들을 active `user_profiles` 한 번으로 batch 조회한 뒤 여기서도 해결되지 않은 bounded legacy ID만 Auth Admin fallback으로 보완한다. Jobber refresh client에는 전체 quote 대신 refresh 전용 DTO만 전달한다.
- Jobs top-level action은 요청 단위 gateway에서 shared token을 한 번 획득하고 동시 401 refresh를 하나로 합친다. 목록 snapshot은 live result의 visible Jobber ID로만 조회하며 supervisor 권한은 계속 live assignment로 검증한다.
- Inventory initial/search page는 활성 행을 안정적인 `created_at DESC, id DESC` 순서로 1,000행씩 반복 조회해 현재 필터의 전체 결과를 전달한다. 기본 `Current stock` 필터는 `out`만 제외하므로 `in_stock`과 `unknown`은 처음부터 모든 카테고리와 함께 보이고, `Out` 필터는 반출 행 전체를 같은 방식으로 조회한다. 수동 `Load more`는 사용하지 않는다. 이 동작은 2026-08-25 사용자 지시로 기존 50-row 성능 정책을 대체한다. Quote Form draft는 최신 in-memory state를 300ms trailing debounce로 저장하되 `pagehide`/unmount에서 flush한다. Settings Labour Rates만 initial chunk에 남고 네 inactive editor는 선택 시 별도 chunk로 로드한다.
- branch production build manifest gzip 비교에서 모든 route initial JS/CSS growth는 10% 미만이었다. Settings initial JS는 166,572→162,172 bytes(-2.642%), route-owned JS는 12,181→7,741 bytes(-36.450%)이고 네 deferred chunk 합계 8,982 bytes는 initial response에서 제외된다. 이 결과는 build artifact 증거이며 live latency는 Sydney preview에서 별도로 측정한다.

승인 경계는 유지한다. DB index, RLS 변경, revision allocation RPC 같은 schema 최적화는 별도 migration review와 production DB 승인 전까지 구현하지 않는다.

---

## 단일 장애 지점 (SPOF)

| 컴포넌트 | 장애 시 | 완화책 |
|---|---|---|
| Supabase DB | 견적 작업 불가 | 실제 데이터 백업은 아직 운영 결정/후속 작업이다. 우선안은 Supabase Pro + PITR이며, 대안은 검증된 cron export 운영이다. |
| Vercel | 앱 접근 불가 | 99.99% uptime, 정적 캐시 |
| Supabase Auth | 새 로그인 불가 (기존 세션 유지) | 세션 7일 |
| Jobber API | 견적 자동 불러오기 실패 | fallback: "수동 입력" 모드, 사용자에게 에러 표시. 캐시(`jobber_snapshot`) 보존 |
| Jobber API | write-back 실패 | local quote 저장 유지, `jobber_sync_status = failed`, Retry 제공 |

> ✅ **견적 저장 원자성·동시성 hardening (2026-07-07):** 견적 본문 저장은 `create_quote_with_children(jsonb)` / `update_quote_with_children(jsonb)` RPC로 `quotes`+자식 테이블을 서버 트랜잭션으로 처리한다. `quotes.version` 기반 낙관적 잠금으로 동시 편집 충돌을 감지한다. Jobber write-back은 외부 API 다중 mutation 특성상 완전 원자화할 수 없으므로, create throttle retry 비활성화와 부분 성공 line id 보존으로 중복 생성 위험을 줄인다. 남은 항목은 `docs/BACKLOG.md` 참조.

---

## AI 견적 자동화 (2026-10-30 로컬 구현)

`lib/ai-quote/`는 과거 견적 가이드와 메모 기반 견적 초안, 정확도 비교를 담당한다. 금액은 기존 decimal.js 계산기가 산출하며 모델이 단가·총액을 정하지 않는다.

| 모듈 | 역할 |
|---|---|
| `config.ts`, `models.ts`, `openai.ts` | 환경별 가용성·모델·한도·프롬프트 버전, 서버 전용 OpenAI Responses API 호출과 오류 분류 |
| `types.ts`, `pii.ts`, `cost.ts` | 공용 초안 타입, 연락처 마스킹, 토큰 비용 계산 |
| `data.ts`, `runs.ts` | 고객 식별 컬럼을 제외한 자료·활성 카탈로그·비교 케이스 로더, 실행 시작·종료와 사용량 기록 |
| `knowledge-stats.ts`, `knowledge-prompt.ts` | 과거 견적의 결정적 통계와 작성·가격 가이드 프롬프트 |
| `similar-quotes.ts` | 유사 예시 선택; 비교 시 기준 견적 자신을 제외 |
| `draft-schema.ts`, `draft-prompt.ts`, `draft-validation.ts`, `draft-service.ts` | 초안 구조·프롬프트·카탈로그 재검증·실행 수명 관리 |
| `price-allocation.ts` | 계산기 총액을 고객용 라인에 결정적으로 배분 |
| `eval-select.ts`, `eval-memo.ts`, `eval-metrics.ts` | scope별 샘플 선택, 정답 필드를 배제한 현장 메모 작성·누출 검사, 실제 계산기 기반 차이·중앙값·출시 기준 |

- `/api/ai/knowledge`, `/api/ai/quote-draft`, `/api/ai/photos/analyze`, `/api/ai/eval/memo`, `/api/ai/eval/run`은 가용성·admin·same-origin·종류별 한도를 확인한다. 비교는 요청 하나당 케이스 하나이며 UI가 순차 호출하고 취소 시 AbortSignal을 전달한다.
- 모든 호출의 기본 모델은 `gpt-6.3-astra`이고 추론 강도는 `high`다. 정확도 비교에서만 명시적으로 `gpt-6.2-sol`을 선택할 수 있다. 자동으로 모델을 변경하지 않는다.
- 서버는 스트림의 완료 이벤트에서만 구조화 출력을 읽고 Zod 검증을 거친다. 중단·거절·불완전 응답은 초안에 적용하지 않는다. 사용량은 일반 입력과 캐시 읽기·쓰기, 출력을 구분해 집계한다.
- Settings > AI는 가이드 검토·승인 뒤 접힌 `Accuracy check (optional)`를 제공한다. `lib/actions/ai-quote.ts`가 제안·목록·메모 수정·케이스 제거를 담당하며 고객 이름은 화면에 전달하지 않는다. 메모 수정 시 기존 비교 결과를 비워 오래된 지표를 표시하지 않는다.
- 비교 케이스는 `ai_quote_eval_cases`에, 누출 경고는 연결된 메모 실행의 `output`에 기록한다. 목록 액션은 현재 수정된 메모의 경고를 다시 계산한다. 기준 견적·계산 행·Jobber 라인은 변경하지 않는다.
- 폼 적용은 `components/quote-form/ai-draft-apply.ts`가 기존 계산 행 형식과 영역을 재사용한다. UI는 저장 전 검토하고 Jobber Sync는 서버 검토 확인을 요구한다.
- 이 상태는 로컬 구현이다. 운영 키·월 한도, 실제 호출 비용·정확도, 운영 DB 적용과 배포는 사용자 승인 및 별도 통합 검증이 필요하다.

## 관련 문서

- DB 테이블·인덱스·RLS DDL: `docs/DB-SCHEMA.md`
- 디렉토리 구조: `docs/CODING-STYLE.md` "파일 구조"
- 보안 모델 상세: `docs/SECURITY.md`
- 환경 변수·배포: `docs/DEPLOY.md`
- 계산 공식: `docs/CALCULATION.md`
- UI 명세: `docs/UI-DESIGN.md`
- 감사 발견 이슈·우선순위: `docs/BACKLOG.md`
- 견적 자동화 아이디어(미구현): `docs/AUTOMATION-IDEAS.md`

---

## 2026-05-29 Area subtotal architecture note

Interior/Exterior grouped totals are derived from existing item snapshots:

- Main quote rows: `quote_items.area_scope_snapshot`
- Option rows: `quote_option_items.area_scope_snapshot`

Main quotes also store separate Interior and Exterior formula min/max selections in `quotes.interior_selected_min`, `quotes.interior_selected_max`, `quotes.exterior_selected_min`, and `quotes.exterior_selected_max` via `0014_add_quote_area_formula_selections.sql`.

The application recalculates grouped totals using saved row snapshots, the quote pricing settings snapshot, and the area-specific formula selections. Stored `quotes.subtotal` is the GST-exclusive sum of the selected Interior subtotal plus the selected Exterior subtotal. Stored `quotes.final_total` remains `quotes.subtotal * 1.10`. Option totals remain option-owned and are not included in the main quote total.

Related design: `docs/superpowers/specs/2026-05-27-quote-workspace-area-subtotals-design.md`.

## 2026-06-26 Roof formula persistence note

Roof calculation is part of the quote workspace and uses the same five formula numbers and shared margin settings as Interior/Exterior. Roof rows are identified through `area_scope_snapshot = 'roof'`.

Repo status: `supabase/migrations/0019_add_roof_formula_selections.sql` adds `quotes.roof_selected_min` and `quotes.roof_selected_max`, and quote create/update/read, detail UI, draft restore, dev-data, and regression tests use those fields.

Operational note: the connected Supabase project has migration `add_roof_formula_selections` applied and `quotes.roof_selected_min` / `quotes.roof_selected_max` present as `NOT NULL` columns.

This is a persistence fix only. The existing five formulas, GST calculation, and material consumer-price basis do not change.

## 2026-05-28 Internal quote memo architecture note

Internal quote memos are stored as child rows in `quote_memos`.

- A quote can have multiple memos, ordered by `position`.
- Empty memo rows are ignored at save time.
- Memos are created, updated, deleted, and read through the app quote Server Actions.
- Memos are app-only. They are not fetched from Jobber and are not written back to Jobber notes, text line items, or public Product / Service line items.
- RLS follows the app v1.0 authenticated-user policy, matching other quote child tables.

## 2026-09-16 Quote Trash and Recovery (production)

- UI Delete → `moveQuoteToTrash({ id, expectedVersion })` → authenticated `soft_delete_quote` → parent lifecycle update + audit event in one transaction.
- `/quotes/trash` inherits the admin Quotes layout. `searchDeletedQuotes` returns only summary fields, ordered by deleted time and ID with 50-row pagination. `restoreQuote` restores the same ID and all original children without recalculation or Jobber synchronization.
- Ordinary list/detail/edit/duplicate/save/retry/refresh lookups exclude archived rows. Import identity lookup intentionally includes both states and refuses archived or ambiguous matches.
- create/update use only the atomic save RPCs. Jobber results use `apply_quote_jobber_result`, which locks the parent and verifies the version captured before the network request; delayed results cannot overwrite archived or restored records.
- The DB locks quote-related writes before row locks and enforces archive guards on parent/child tables. This favors predictable data preservation for the current small internal team; higher write volume would require measuring lock contention before changing the lock design.
- Migration `20260916023434` and release `9668a93` are deployed to production after export/restore verification. All existing quote data matched before/after the migration. See the implementation plan for rollout evidence and forward-fix rollback.

## 2026-10-14 Timber paint comparison (branch only)

- Main material `timberRole` and stable `logicalKey` select comparison membership. Super uses Main directly; Aqua is a projection with manually selected products and field-level overrides. The UI and server share `lib/quote-paint-comparison.ts` and the existing formula/Area calculator.
- Only Aqua configuration is stored in `quotes.paint_comparisons`; shared work and Super materials are not copied. Unchecking preserves dormant input, source deletion removes it, and source-product replacement requires acknowledgement.
- Server quote actions resolve trusted snapshots, recalculate signed Ex GST difference and attach it to one public Optional line. Public base prices stay manual. Save uses the existing atomic child RPC and quote version; duplicate rekeys both material and comparison identity and removes remote associations.
- Optional observations and mutation policies stay separate through saved lines and durable sync. `selected` is read-only observation. Existing connected ordinary lines preserve omitted flags, while unlinked copied lines retain their explicit create intent. Historic queued payloads keep their original contract.
- New SQL migrations are authored and tested locally; no production DB or deployment changes have been made for this feature.
