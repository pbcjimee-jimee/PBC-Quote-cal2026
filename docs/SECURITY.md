# SECURITY.md — 보안 규칙 & 위험 작업 (공용)

> Codex는 이 규칙을 절대 어기지 말 것.

---

## 절대 금지 사항

### 1. 환경 변수 commit 금지

- `.env*` 파일은 `.gitignore`에 등록
- `.env.example`만 commit (placeholder 값으로)
- 비밀번호·API 키 절대 commit 금지
- Supabase Personal Access Token(`sbp_...`), Vercel token, SSH private key는 채팅·문서·git 파일에 남기지 않고 로컬 CLI 인증 저장소에만 둔다.

### 2. `SUPABASE_SERVICE_ROLE_KEY` 사용 제한

- **서버 전용 경계에서만 사용**: 인가된 Server Actions·Route Handlers와 서버 helper만 허용한다.
- Client Component에서 import 금지
- 브라우저 번들에 절대 포함 금지
- `lib/supabase/server.ts`, `lib/jobber/tokens.ts`, `lib/user-profiles.ts`와 내부 오류 helper `lib/actions/action-error.ts`는 `import 'server-only'` 가드를 유지한다. 테스트 대체는 Vitest 전역 `tests/server-only-setup.ts`에서만 수행한다.

### 3. 민감 정보 로그 금지

- `actual_price`는 현재 소비자가 기준으로 운용되더라도 내부 가격 스냅샷 필드이므로 로그 출력 금지
- 사용자 이메일·고객 정보 로그 최소화
- `console.log` 디버깅 후 반드시 제거

### 4. Raw SQL 회피

- Supabase 클라이언트 사용 (자동 parameterized)
- 불가피하게 raw query 필요 시 **parameterized query** 사용
- 문자열 concat으로 SQL 만들기 금지

### 5. XSS 방지

- `dangerouslySetInnerHTML` 금지
- React 자동 escape 사용
- 사용자 입력은 항상 Zod 검증

### 6. Jobber API token

- Server-side 저장만 (`jobber_tokens` 테이블). Jobber is a shared company-level connection for allowed app users: the app uses the latest token row globally, and `user_id` remains the owner row for the user who connected/reconnected Jobber.
- 클라이언트에 절대 노출 금지
- 토큰을 저장·갱신하는 모든 환경(로컬 개발 포함)에서 `JOBBER_TOKEN_ENCRYPTION_KEY`가 필수다. NODE_ENV와 무관하게 누락 시 저장을 거부한다. DB 및 로컬 `.jobber.local.json`의 새 token 값은 AES-256-GCM으로 암호화한다. 기존 평문 읽기 호환이 기존 저장물의 재암호화·회전 완료를 뜻하지 않는다.
- Jobber 서버 기능이 차단된 제한 Preview는 자격증명·암호화 키를 주입하지 않는 기존 격리 정책을 유지한다.
- Refresh token 자동 갱신 구현
- controlled write-back 구현 시 quote line item update에 필요한 최소 write scope만 허용
- broad `manage`, `delete`, unrelated write scope는 거부
- Jobber GraphQL mutation은 allowlist된 quote write-back 함수에서만 실행
- material 가격 스냅샷(`actual_price`)과 내부 material 상세는 Jobber payload에 포함 금지
- OAuth callback은 state 일치 검증 → active admin 인가 → code 교환·scope 검증·암호화 저장 순서다. 인가 전 토큰 교환을 금지하고 사용자에게 오류 원문을 반환하지 않는다. connect 인가 거부의 직접 signOut은 신뢰 출처 GET만 허용하며, 비신뢰 요청은 확인 화면으로 보낸다. callback의 인가 거부 처리는 먼저 검증한 OAuth state를 전제로 한다.

### 7. Local draft 저장 제한

- `localStorage` draft에는 Jobber expense, financial summary, 원본 fetch 응답 전체처럼 견적 작성에 직접 필요 없는 민감 fetch 결과를 저장하지 않는다.
- draft는 저장 시각을 함께 저장하고 기본 7일 만료로 정리한다.
- key는 `pbc-quote-draft:<userId>:<quoteId|new>`, envelope에는 `ownerId`를 저장한다. 소유 불일치·무소유 legacy 초안은 삭제하며 앱 헤더 로그아웃 시 로컬 초안과 대기 중 저장을 정리한다. 배포 전의 무소유 초안은 복원하지 않는다.
- 사용자가 로컬 draft를 수동 삭제할 수 있는 "clear local drafts" 동선을 제공한다.
- PWA 설치 안내는 dismiss 선호(`pbc-install-guidance-dismissed`) 외의 데이터를 저장하지 않는다.

### 8. PWA 서비스 워커·캐시

- CSP에 `worker-src 'self'`를 명시해 same-origin 서비스 워커만 허용한다.
- 서비스 워커는 오프라인 안내를 위한 `/offline`과 그 화면에 필요한 공개 브랜딩 아이콘(`/icons/icon-192.png`)만 프리캐시한다.
- 인증된 HTML, 견적·가격 데이터, API, Supabase, Server Actions, RSC payload는 절대 캐시하지 않는다. 네비게이션은 network-first로 처리하고 네트워크 실패 시에만 `/offline`을 반환한다.
- 캐시 범위를 늘리는 변경은 stale 견적·가격 노출 리스크를 보안 리뷰한 뒤 사용자 승인을 받는다.

### 9. 로그아웃 요청 출처

- `/api/auth/signout` GET은 `Sec-Fetch-Site: same-origin` 또는 `none`만 직접 signOut한다. 헤더가 없을 때만 동일 Origin, 또는 Origin도 없으면 동일 Referer를 확인한다. same-site/cross-site·출처 증거 없음은 `/login/signout`으로 보내며 세션은 변경하지 않는다.
- `/login/signout`은 사용자가 직접 제출하는 POST form이며 자동 제출하지 않는다. POST는 요청 Origin과 URL origin의 정확한 일치를 필수로 하고 실패 시 403, 성공 시 signOut 후 303으로 `/login`에 보낸다. 확인 화면은 로그인 보호로 재리디렉션하지 않아 루프를 만들지 않는다.
- 공통 판정은 `lib/security/request-origin.ts`, endpoint와 확인 페이지는 `app/api/auth/signout/route.ts`, `app/(auth)/login/signout/page.tsx`를 따른다.

### 10. 감사 actor와 가격 이력

- 새 `20261021094546_enforce_audit_actor_integrity.sql`의 `zz_enforce_audit_actor_integrity` 트리거가 사용자 JWT의 `auth.uid()`를 강제한다. quotes·quote_memos의 created_by는 INSERT 시 현재 사용자로, UPDATE 시 기존값으로 고정한다. quotes·pricing_settings의 updated_by는 INSERT/UPDATE 시 현재 사용자로 고정하며 quote_price_revisions.changed_by는 INSERT 시 고정한다.
- 가격 이력은 authenticated에 append-only다. UPDATE/DELETE grant를 회수하고 활성 admin의 SELECT/INSERT 정책만 둔다. client/정상 action이 보낸 actor만으로 보안 경계를 대신하지 않는다.
- 트리거 함수는 SECURITY INVOKER·빈 search_path를 유지하고 직접 EXECUTE 권한을 회수한다. `auth.uid()` NULL인 service/유지보수는 제공 attribution을 유지하며 기존 행을 소급 수정하지 않는다.
- 이 항목은 **로컬 구현 상태이며 Preview/운영 미적용**이다. `docs/DEPLOY.md`의 Preview-first smoke와 운영 사용자 명시 승인 게이트를 따른다. lifecycle·sync operation/recovery의 기존 actor 고정과 service-only job snapshot 경계는 유지한다.

### 11. 사용자 노출 오류와 내부 진단

- DB·Jobber 등 의존성 오류는 `safeErrorMessage`의 분류별 안전 문구와 12자리 Ref로 반환한다. 기존 사용자용 Zod·권한·충돌·마지막 admin 안내 계약은 유지한다.
- 서버 로그는 reference·context·category, 형식 검증된 code/name/HTTP status만 기록한다. 원문 message·stack·details·hint·token·내부 가격·고객 payload는 기록하지 않는다. OAuth callback도 stage와 검증된 status만 기록한다.
- 앱/global 오류 경계는 Retry·홈·Quotes와 형식 검증된 digest만 표시하고 `error.message`를 렌더하지 않는다. 과거 DB 저장 오류 문자열은 이번 변경에서 소급 수정하지 않는다.

### 12. 외부 URL과 CSP

- Jobber 링크는 `lib/jobber/url.ts`의 `getSafeJobberUrl`로 HTTPS 및 `getjobber.com`/`*.getjobber.com` host만 허용하고 username/password가 있는 URL은 거부한다. 저장 validator와 Customer/Job 상세 렌더링에서 모두 검사한다.
- `next.config.ts`의 connect-src는 self와 설정된 `NEXT_PUBLIC_SUPABASE_URL` origin으로 제한한다. Preview는 고정 테스트 Supabase origin만 사용하고 브라우저에서 쓰지 않는 `api.getjobber.com`을 허용하지 않는다. URL 미설정 시 코드에 Supabase wildcard fallback이 있으므로 운영에는 정확한 프로젝트 URL을 설정해야 한다.
- script/style `unsafe-inline`은 현재 남아 있으며 nonce 전환 완료로 표현하지 않는다.

---

## AI 견적 자동화 (운영 DB 적용 2026-10-31, 배포 전)

- **S1 — 키 보호:** `OPENAI_API_KEY`는 서버에서만 사용하고 클라이언트 번들·응답·로그에 포함하지 않는다. OpenAI SDK는 공식 API 주소로 고정하고 리디렉션과 SDK 로그를 차단한다. 빌드 후 `.next/static`에서 키 식별 문자열이 없는지 검사한다.
- **S2 — 요청 인가:** 모든 AI·OneDrive 라우트와 Server Action은 `requireAiQuoteUser()`(활성 admin + `jimee@paintbuddyco.com.au`)와 same-origin 요청을 확인한다. 다른 계정에는 AI 화면을 숨긴다.
- **S3 — 환경 격리:** Preview와 인증 없는 개발 모드에서는 AI 호출을 차단한다. Preview에 OpenAI 키 또는 이전 공급자의 키를 주입하면 환경 검증이 실패한다.
- **S4 — 호출 한도:** 사용자별 최근 24시간의 실행 종류를 분리해 초안 20회, 가이드 분석 3회, 비교 메모 20회, 비교 초안 20회를 제한한다.
- **S5 — 입력·출력 경계:** 메모·과거 견적·Jobber 텍스트는 신뢰하지 않는 자료로 감싸며, 구조화 출력과 Zod 재검증·활성 카탈로그 ID 대조를 거친다. 비교 메모 입력 타입은 수치·제품·공식 필드를 받지 않고 허용 필드만 직렬화한다.
- **S6 — 개인정보:** 고객 식별 컬럼을 AI 자료로 조회하지 않으며 메모·공개 문구의 이메일·전화번호를 마스킹한다. 비교 목록에는 Jobber 견적 번호와 작업 유형만 표시한다. 비교 메모의 금액·일수/리터·제품 이름 누출은 텍스트 경고로 표시하고 관리자가 수정할 수 있다.
- **S7 — 저장·동기화:** AI와 비교 라우트는 `quotes`, `quote_items`, `jobber_quote_lines`를 직접 생성·수정하지 않는다. 초안은 폼에서 검토·적용하고 일반 저장 흐름을 사용하며, AI 견적의 Jobber Sync는 서버 검토 게이트를 통과해야 한다.
- **S8 — DB 권한:** `ai_quote_*`·`microsoft_tokens` 테이블과 가이드 승인 RPC는 `app_auth.is_ai_quote_user()`(소유자 계정 전용) RLS와 actor 보호를 사용한다. 실행·가이드의 DELETE는 허용하지 않으며, 관리자의 샘플 제거를 위한 `ai_quote_eval_cases` DELETE만 예외다. 샘플 제거는 기준 견적을 삭제하지 않는다.
- **S9 — 오류·로그:** 오류는 `safeErrorMessage`로 반환한다. 프롬프트·메모·고객 자료·내부 가격을 로그에 기록하지 않는다. 실행에는 마스킹된 메모·검증된 출력과 사용량·오류 코드만 기록한다.
- **S10 — 지출 통제:** OpenAI 프로젝트 예산과 별도로 앱 월 예산(기본 $30, `ai_quote_settings`)을 모든 AI 호출 전에 검사한다. 사진 분석 1회에 이어지는 첫 초안만 예산 도달 후에도 허용한다.
- **S11 — OneDrive:** 위임 권한은 `Files.Read`·`User.Read`·`offline_access`(읽기 전용)뿐이다. PKCE + state 쿠키를 쓰고, 콜백에서 Microsoft 계정 메일이 소유자 계정일 때만 토큰을 저장한다. 토큰은 `JOBBER_TOKEN_ENCRYPTION_KEY` 기반으로 암호화한다. `MICROSOFT_*`는 서버 전용이며 Preview에 있으면 빌드를 거부한다.
- **S12 — 사진 개인정보:** 앱은 썸네일을 메모리에서만 쓰고 JPEG EXIF(APP1)를 제거한다. OpenAI에는 썸네일과 `photo NN` 번호를 보내고 폴더·파일 이름과 주소는 보내지 않는다. 실행 기록에는 findings·사진 수·Graph 항목 ID만 남긴다. Responses API는 `store: false`로 호출하며 메모·사진 앞의 지시문에만 30분 캐시 경계를 설정한다. 별도 데이터 보존 조건은 [OpenAI 프로젝트 정책](https://developers.openai.com/api/docs/guides/your-data)에서 확인한다.
- **S13 — AI 검토 잠금(2026-10-31):** AI 초안이 들어간 견적은 소유자가 검토를 확인하기 전까지 Jobber로 보낼 수 없다. 저장 후 동기화, 동기화 재시도, 다른 admin의 복제 모두 막는다. 다른 계정은 `public.quote_has_pending_ai_review()`(예/아니오만 반환, SECURITY DEFINER)로 대기 여부만 알 수 있다. AI 기록 연결이 실패하면 화면이 실행 ID를 유지하고 다시 저장하게 한다.
- **남은 위험(수용):**
  - DB 동기화 요청 RPC 자체는 AI 검토를 강제하지 않는다. 앱 서버를 거치지 않고 API를 직접 호출하는 admin은 막지 못한다. admin은 신뢰하는 직원이고 Jobber에도 직접 접근할 수 있어 업무 안전장치 수준으로 둔다.
  - 동시 요청 경합으로 하루 한도나 사진 분석 1회 예산 예외가 한 번 더 쓰일 수 있다. 건당 비용은 모델과 사용량에 따라 달라진다.
  - 메모 등 자유 입력에 적힌 주소는 자동으로 걸러지지 않는다. 화면 안내로 입력하지 않게 한다.

키·월 한도·실제 OpenAI 호출과 운영 DB/RLS 검증은 로컬 구현이나 모의 테스트 통과와 구분한다. 기존 설계는 `docs/superpowers/specs/2026-10-30-ai-quote-automation-design.md` §10·§12를 참고한다.

## RLS (Row-Level Security)

- **모든 테이블 RLS 켜기** (`enable row level security`)
- `user_profiles`의 활성 `admin`/`supervisor` 역할과 `app_auth.current_role()`을 정책의 진실의 원천으로 사용한다.
- admin은 기존 견적·Settings 기능과 사용자 관리·Jobs·Inventory를 사용한다. supervisor는 Job Expenses(`/jobs`)와 Inventory만 사용하며 `warehouse_inventory`의 재고 이동 필드만 수정할 수 있다.
- active admin이 0명이 되는 강등·비활성화·삭제는 transaction 직렬화 trigger가 DB 경계에서 거부한다.
- supervisor의 Jobber job 권한은 cached snapshot scope를 지속 권한으로 신뢰하지 않고, 목록·상세·강제 refresh 전에 현재 live 배정을 재확인한다.
- 미인증 사용자와 active 프로필이 없는 사용자는 모든 앱 테이블 접근을 거부한다.
- RLS 자동 테스트 (`tests/rls.test.ts`)로 검증 필수

Progress Invoice는 role 브랜치와 릴리스에 포함되지 않는다. 기존 원격 Progress Invoice 스키마는 별도 소유 상태로 남아 있으며, 별도 브랜치에서 해당 스키마의 access lock 선행 조건을 확보하기 전까지 role production 적용은 차단한다.

### 로그인 허용 판정

- 로그인 성공 후 현재 세션의 active `user_profiles` 행을 반드시 조회하고, 행이 없거나 비활성이면 즉시 sign out한다.
- `ALLOWED_LOGIN_EMAILS`가 설정된 환경에서는 프로필 허용 조건에 더해 이메일도 일치해야 하는 추가 AND 백스톱으로 사용한다.
- `ALLOWED_LOGIN_EMAILS`가 비어 있으면 이메일 제한은 적용하지 않으며, active 프로필과 역할이 최종 판정 기준이다.
- 역할 값이나 사용자 ID를 클라이언트 payload에서 신뢰하지 않는다.
- 사용자 관리의 기존 대상은 `user_profiles` 존재를 먼저 확인한 뒤 Auth Admin ban/unban/password reset을 호출한다. 공유 `auth.users`의 타 앱 UUID를 수정하지 않는다. 프로필 갱신 실패의 ban 롤백은 원래 `banned_until`의 남은 기간을 복원한다. 신규 생성 실패 cleanup은 그 요청이 생성한 Auth ID만 대상으로 한다.

---

## 위험 작업 (사용자 명시 승인 필요)

다음 작업은 **사용자가 명시적으로 승인하기 전까지 실행 금지**:

| 작업 | 영향 |
|---|---|
| 프로덕션 Supabase DB 마이그레이션 적용 | 데이터 손실 가능 |
| Vercel 환경 변수 변경 | 서비스 중단 가능 |
| Vercel 도메인 설정 변경 | 도메인 무효화 가능 |
| 사용자 데이터 영구 삭제 (quotes, products bulk delete) | 복구 불가 |
| `git push --force` | 다른 사람의 작업 손실 |
| `git reset --hard` | 로컬 작업 손실 |
| Jobber OAuth 앱 설정 변경 (v1.1+) | 인증 중단 |
| Jobber write-back을 production quote에 적용 | 외부 Jobber 견적 데이터 변경 |
| `package.json` 메이저 버전 업그레이드 | 브레이킹 체인지 위험 |
| 새 외부 의존성 추가 | 보안·라이선스 검토 필요 |
| push·배포 | 원격 코드·운영 반영 |

### 사용자 승인 받는 방법

1. 작업 의도를 명확히 설명 ("Production DB에 마이그레이션 0003을 적용하려고 합니다")
2. 영향 범위·롤백 가능성 알림
3. 사용자 "예/확인" 응답 받은 후에만 실행
4. 자동 진행 금지

---

## 코드 리뷰 보안 체크리스트

PR 머지 전 다음을 반드시 확인:

- [ ] 환경 변수가 클라이언트 번들에 포함되지 않음
- [ ] `SERVICE_ROLE_KEY`가 인가된 서버 경계에서만 사용되며 필수 모듈의 server-only 가드를 유지함
- [ ] 토큰 저장·갱신 환경의 암호화 키, actor 강제·가격 이력 append-only, URL allowlist·오류 안전 문구·로그아웃 출처 정책을 확인함
- [ ] 모든 Server Action에 Zod 검증 있음
- [ ] RLS 정책이 새 테이블에도 적용됨
- [ ] 사용자 입력 → DB 흐름에 SQL injection 가능성 없음
- [ ] 민감 정보 (`actual_price`, 이메일)가 응답 페이로드에 불필요하게 포함되지 않음
- [ ] `localStorage` draft에 Jobber expense/financial summary 같은 불필요한 fetch 결과가 저장되지 않음
- [ ] PWA 서비스 워커가 오프라인 안내 외의 인증·견적·가격 데이터를 캐시하지 않음
- [ ] `dangerouslySetInnerHTML` 사용 없음
- [ ] 새 의존성이 사용자 승인을 받았는지

---

## 충돌·의심 상황

| 상황 | 행동 |
|---|---|
| "이거 보안에 영향 있을까?" | 사용자에게 물어보고 진행 |
| RLS 정책 변경 필요 | 사용자 승인 + `tests/rls.test.ts` 통과 후 머지 |
| 새 외부 API 키 필요 | 사용자에게 키 발급·저장 방법 문의 |
| CLI access token 입력 필요 | 사용자가 로컬 `cmd` 창에 직접 입력. 채팅에 붙여넣지 않음 |
| 동일 버그 3회 시도 실패 | 중단, `gstack-investigate` 또는 사용자 문의 |

---

> 문서 변경 이력은 `PROGRESS.md` 참조.

## 2026-09-16 견적 삭제·복구 경계 (운영 적용 완료)

`quotes`의 앱 삭제는 soft-delete RPC만 사용한다. authenticated/service_role의 부모 DELETE를 DB 권한에서 차단하고 삭제된 견적과 자식은 trigger로 수정·삭제를 거절한다. admin만 `/quotes/trash`와 lifecycle RPC에 접근하며 supervisor/anon은 복구·사건 이력에 접근할 수 없다. actor와 시각은 DB가 정하고 audit는 복구 후에도 남는다.

create/update는 원자적 저장 RPC만 사용하며 개별 child DELETE/INSERT 및 실패 보상 parent DELETE 경로는 제거했다. Jobber identity 검사는 archived 행도 포함한다. 외부 동기화 직전 활성 상태와 version을 확인하고 결과 적용은 버전이 고정된 RPC로 처리한다. 이미 Jobber로 전송된 요청 자체를 로컬 휴지통이 취소할 수는 없다.

사용자 명시 승인 후 백업 복원과 schema/RPC 상태를 확인하고 운영에 적용했다. 롤백 시 보존 컬럼·이력을 삭제하거나 부모 DELETE 권한을 다시 열지 않는다. 자세한 절차와 검증 증거는 `docs/superpowers/plans/2026-09-16-quote-trash-and-recovery.md` 7·10절을 따른다.
