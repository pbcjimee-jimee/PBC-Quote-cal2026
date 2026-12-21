# Phase 1 견적 중복·금액 불일치 방지 및 Jobber 미완료 점검 구현 계획

> **구현 담당자 안내** · `superpowers:executing-plans`로 아래 순서대로 진행한다. 작업별 위임이 선택되면 `superpowers:subagent-driven-development`를 사용한다. 체크박스는 구현과 검증이 끝날 때 갱신한다.

| 항목 | 내용 |
|---|---|
| 목표 | 같은 작업을 AI로 다시 적용해도 금액이 늘지 않고, 화면과 저장 금액이 일치하며, Jobber 미완료 건을 재전송 없이 분류할 수 있게 한다. |
| 설계 | 기존 저장 계산 규칙을 공용 함수로 표현한다. AI가 생성한 행의 교체 가능 여부와 가격 배분 정보를 분리한다. Jobber는 DB 기록을 읽어서만 점검한다. |
| 기술 | Next.js 16.4.3, React 19.2.4, TypeScript strict, decimal.js, Zod, Vitest, Supabase |
| 기준 | 2026-12-09 · `codex/phase-1-quote-integrity` · [main 기준 커밋 2c3c0cf](https://github.com/pbcjimee-jimee/PBC-Quote-cal2026/commit/2c3c0cf1c88506ee4127ced20f460bf80b635679) |
| 상태 | 작업 1~6 구현·검증 및 독립 검토 완료. 로컬 브랜치에 보존했다. 커밋·푸시·운영 배포는 하지 않았다. |
| 관련 명세 | [계산 규칙](../../CALCULATION.md) · [계산 API](../../CALCULATION-API.md) · [구역 소계](../specs/2026-05-27-quote-workspace-area-subtotals-design.md) · [AI 견적 §8](../specs/2026-10-30-ai-quote-automation-design.md) · [AI 옵션](2026-11-12-ai-optional-items.md) · [Jobber 동기화](../specs/2026-09-17-jobber-durable-sync-design.md) · [복구 경계](../specs/2026-10-16-jobber-reviewed-recovery.md) |

## 검토할 동작과 기본안

1. **Replace의 범위**는 이번에 선택한 종류의 이전 AI 항목으로 제한한다. 수동·사용자 수정·Jobber 연결 항목을 보호한다. 기존 견적에서 출처가 불분명할 때는 이름으로 삭제하지 않는다.
2. **구역 미지정 처리**는 현재 서버의 저장 기준을 유지한다. 전부 미지정이면 전체 공식 금액을 최종 금액으로 표시한다. 일부 미지정이면 지정된 구역만 합산하고 제외 내용을 표시한다. 구역별 소계 자체에는 미지정 행을 넣지 않는다.
3. **Jobber 점검**은 미완료 상태와 다음 조치를 구분해 보고하는 데서 끝낸다. 전송, 재시도, 복구 확정은 각각 별도 판단이 필요하다.

## 공통 제약

- 먼저 [핵심 결정](../../DECISIONS.md), [코딩 규칙](../../CODING-STYLE.md), [보안](../../SECURITY.md), [화면 기준](../../UI-DESIGN-SYSTEM.md), [견적 폼](../../UI-QUOTE-FORM.md)을 읽는다. 구현 전 설치된 Next.js의 `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md`와 `07-mutating-data.md`를 확인한다.
- 5개 공식, 구역별 Low/High, Roof 요율, GST 10%, 가격 스냅샷, Main과 Options 분리, 수동 가격 정책을 유지한다. 금액 연산은 `Decimal`로 하고 표시·저장 경계에서만 기존 반올림을 적용한다.
- 기존 활성 사용자·소유자 검증, AI 검토 잠금, 견적 버전 충돌 검사, 내부 메모 비공개, Jobber 쓰기 범위를 유지한다. 조회 자료는 집계만 남기고 고객 정보·토큰·원가·원본 요청을 출력하지 않는다.
- 새 의존성, DB 스키마·운영 데이터 변경, 과거 견적 일괄 정정, 실제 AI 호출·Jobber 전송, 커밋·푸시·배포는 이 계획 작성에 포함하지 않는다. 기존 `AGENTS.md`·`CLAUDE.md` 변경을 보존한다.
- Phase 2의 보안·패키지, Phase 3의 전체 통계·Sync Issues 화면, Phase 4의 전체 변경 비교·Undo·AI 이력은 별도다. 여기서는 중복과 삭제를 막는 데 필요한 안내만 추가한다.
- **예정 역할** · 구현·테스트는 implementer(GPT-6.3 Astra / high), 검토·QA는 analyst(GPT-6.3 Astra / high) 기준이다. 실제 위임 여부는 실행 방식에 따른다. 같은 파일을 수정하는 작업은 순차로 진행한다.

## 검토할 위험과 검증 위치

| 위험 | 기대 결과 | 담당 작업 |
|---|---|---|
| 지정 구역에 0원 행만 있고 미지정 행에만 비용이 있음 | 지정 행 존재 여부로 판정하고 제외분을 알린다. | 1, 2 |
| 이전 견적·초안에 AI 생성 정보가 없거나 불완전함 | 출처를 추측하지 않고 기존 데이터를 보존한다. | 3, 4 |
| 동일 제품을 서로 다른 방·공정에서 사용함 | 정상 항목을 합치거나 제거하지 않는다. | 3 |
| 적용 도중 구역 생성이 실패하거나 다른 편집이 발생함 | 실패·취소 시 기존 폼을 보존하고 재시도해도 한 번만 적용한다. | 4 |
| 오래된 버전·다른 견적·불확실한 외부 전송 기록이 존재함 | 현재 버전 재시도 대상으로 잘못 분류하지 않는다. | 5 |

## 작업 순서와 파일 소유 범위

금액 기준을 먼저 확정해 AI 적용·재계산에서 재사용한다. 작업 5는 코드 변경과 독립적인 읽기 전용 점검이다. 아래 경로는 저장소 루트 기준이고, 각 작업의 테스트부터 작성한다.

| 작업 | 변경 대상 | 결과 |
|---|---|---|
| 1 | `lib/quote-calculation-totals.ts`, `lib/actions/quotes.ts`, `lib/dev-data.ts` | Main 최종 금액 선택 기준 통일 |
| 2 | `components/quote-form/{quote-form,final-summary,jobber-sync-confirm-dialog}.tsx`, `components/quote-detail/quote-detail-view.tsx` | 작성·수정·상세·동기화 미리보기 일치 |
| 3 | `components/quote-form/ai-draft-apply.ts`, `components/quote-form/quote-draft.ts` | AI 항목 추적 및 보호 규칙 |
| 4 | `components/quote-form/{quote-form,ai-draft-panel}.tsx` | 재적용·수정·복원·실패 처리 연결 |
| 5 | `lib/jobber/sync-runner.ts`, `lib/actions/quotes.ts`, `supabase/migrations/20260917025111_add_jobber_durable_sync.sql` 읽기 전용 | 미완료 건 분류와 안전한 다음 조치 |
| 6 | 위 구현 파일, `lib/{quote-labour,public-line-money}.ts`, `app/styles/components.css`, 관련 테스트 및 로컬 화면 | 통합 점검에서 발견한 계산·표시·포커스 문제 수정과 재검증 |

### 작업 1. 저장 기준을 공용 계산 함수로 고정

**담당 모델** · implementer, GPT-6.3 Astra / high

**현재 근거** · `lib/actions/quotes.ts`의 `calculateMainQuoteSubtotal`은 지정된 행이 없으면 전체 공식을 사용한다. `calculateAreaSubtotalBreakdown`은 세 구역만 더한다. 모의 입력에서 저장 소계 $600.00, 구역 합계 $0.00을 재현했다. 운영 조회에서 전부 미지정인 양수 견적 2건과 비용이 있는 미지정 행이 섞인 견적 5건을 확인했다. 이 수치만으로 고객 전송 오류를 단정하지 않는다.

- [x] **1.1** `tests/quote-calculation-totals.test.ts`에 다음 단언을 추가한다. 첫 사례는 기본 설정, 공식 1/1, 자재 $100 × 1, 1일 × 1명이다. 혼합 사례는 기존 `areaSubtotalMaterials`와 공식 1/1을 쓴다.

```ts
// uses the overall formula only when no material has an assigned scope
expect(unassigned.areaBreakdown.finalSubtotal.toFixed(2)).toBe('0.00')
expect(unassigned.payable.subtotal.toFixed(2)).toBe('600.00')
expect(unassigned.payable.finalTotal.toFixed(2)).toBe('660.00')
// excludes unassigned rows even if all assigned rows have zero value
expect(zeroAssigned.payable.subtotal.toFixed(2)).toBe('0.00')
expect(mixed.payable.subtotal.toFixed(2)).toBe('2800.00')
expect(mixed.areaBreakdown.unassigned.materialMarket.toFixed(2)).toBe('50.00')
```

- [x] **1.2** `npm.cmd run test:run -- tests/quote-calculation-totals.test.ts`로 새 단언이 `payable` 부재 때문에 실패하는지 확인한다.
- [x] **1.3** `lib/quote-calculation-totals.ts`에 다음 계약을 추가한다. `calculateMainQuoteTotals`의 기존 전체 공식 결과와 구역별 산출물은 유지하고 `payable`을 추가한다.

```ts
export interface MainPayable {
  basis: 'overall' | 'grouped'
  subtotal: Decimal
  finalTotal: Decimal
}
export function resolveMainPayable(hasAssignedRows: boolean, overall: Decimal, grouped: Decimal): MainPayable
```

- [x] **1.4** `hasAssignedRows`는 Interior·Exterior·Roof 중 유효한 scope를 가진 행이 하나라도 있는지로 판단한다. 선택한 소계에 기존 `calculateFinal`을 한 번 적용한다. 서버와 개발용 저장의 `calculateMainQuoteSubtotal`도 같은 선택 함수를 사용한다. 서버는 검증·재고정된 입력과 기존 `calculateFormulaLabourDays`를 그대로 사용한다. 항목 없는 과거 견적의 상위 노무값을 0으로 바꾸지 않는다.
- [x] **1.5** `tests/quote-actions.test.ts`, `tests/quote-actions-supabase.test.ts`에서 생성·수정 RPC에 실리는 `quote.subtotal`과 `quote.final_total`을 위 사례와 대조한다. 빈 견적, Roof만 있는 견적, 서로 다른 구역별 공식, 소수 일수, 별도 Options도 기존 결과를 유지한다.
- [x] **1.6** `npm.cmd run test:run -- tests/quote-calculation-totals.test.ts tests/quote-actions.test.ts tests/quote-actions-supabase.test.ts tests/paint-comparison-client.test.ts`에서 실패 0건을 확인한다.

### 작업 2. 화면과 전송 미리보기에 같은 금액 사용

**담당 모델** · implementer, GPT-6.3 Astra / high

- [x] **2.1** `tests/quote-ui.test.tsx`, `tests/quote-workspace-ui.test.tsx`, `tests/jobber-sync-confirm-dialog.test.tsx`에 아래 회귀 사례를 추가한다. 기존 혼합 견적의 구역 합계 우선 테스트도 유지한다.

```ts
// displays the saved unassigned subtotal on detail, review and the mobile bar
expect(detailText).toContain('$600.00')
expect(reviewText).toContain('$660.00')
expect(syncPreview.pbcSubtotal.toFixed(2)).toBe('600.00')
// keeps mixed-scope exclusions explicit before sync
expect(dialogText).toContain('1 unassigned material')
expect(dialogText).toContain('$50.00')
expect(createQuote).not.toHaveBeenCalled() // Cancel
expect(updateQuote).not.toHaveBeenCalled()
```

- [x] **2.2** `npm.cmd run test:run -- tests/quote-ui.test.tsx tests/quote-workspace-ui.test.tsx tests/jobber-sync-confirm-dialog.test.tsx`로 미지정 최종 금액과 확인 문구가 기존 화면에서 실패하는지 확인한다.
- [x] **2.3** `FinalSummary`와 모바일 저장 바, `calculateJobberSyncPreview`의 `pbcSubtotal`은 작업 1의 `payable`을 사용한다. `applyAiDraft`와 `recalculateAiPrices`의 배분 입력은 `payable.finalTotal`이다. 금액을 GST 포함으로 두 번 변환하지 않는다.
- [x] **2.4** `QuoteDetailView`는 지정된 행이 없는 저장 견적에서 저장된 `quote.subtotal`과 `quote.finalTotal`을 표시한다. 지정된 행이 있으면 기존 세 구역 스냅샷 합산을 유지한다. 모든 위치의 GST는 같은 기준의 총액에서 소계를 뺀다. 과거 저장값과 계산값에 차이가 있어도 읽기 과정에서 저장을 실행하지 않는다.
- [x] **2.5** 모두 미지정이면 전체 공식을 사용한다는 안내를 표시한다. 혼합이면 기존 `areaBreakdown.unassigned`의 건수·자재 RRP 합계·인공수를 Review와 기존 Sync 확인창에 표시한다. 이 값은 마진 포함 견적 차액과 구분한다. 새 대화상자 없이 기존 확인·취소 흐름을 유지하고 앱 저장은 허용한다. Options 가격은 Main에 합산하지 않는다.
- [x] **2.6** 2.2 명령을 재실행한다. 모바일·데스크톱, 취소·Escape, 기존 저장 견적 교체 확인과 AI 검토 잠금까지 모두 통과해야 한다.

### 작업 3. 교체할 수 있는 AI 항목과 보존할 항목 구분

**담당 모델** · implementer, GPT-6.3 Astra / high

**현재 근거** · `planAiDraftApplication`은 Replace에서도 기존 Main 자재 뒤에 새 자재를 붙인다. 반대로 Jobber ID가 없는 기존 공개 라인과 새 옵션의 제목에 일치하는 카드가 사라질 수 있다. `aiLineMeta`는 가격 계산과 불러온 옵션 연결에도 쓰이므로 생성 출처를 보장하지 않는다.

- [x] **3.1** `tests/ai-draft-apply.test.ts`에서 기존 `draft()`, `selection()`, `current()`, `bedroom`을 사용한다. 첫 결과를 다음 입력으로 전달하고 두 번째 실행은 새 run과 새 work item ID로 같은 작업을 구성한다. 두 번 모두 기본 설정과 초안에서 선택한 공식 3/5로 계산해 작업 1의 금액을 비교한다. 수동·연결·비교 라인 보존은 별도의 입력으로 검사한다.

```ts
// replacing regenerated work preserves the original labour and total
expect(second.materials).toHaveLength(1)
expect(secondTotals.materialLabour.labourDays.toString()).toBe('6.5')
expect(secondTotals.payable.finalTotal.toFixed(2)).toBe('4643.57')
expect(secondTotals.payable.finalTotal.eq(firstTotals.payable.finalTotal)).toBe(true)
// protects local, remote and comparison rows without creating pending deletions
expect(second.jobberQuoteLines).toEqual(expect.arrayContaining([manual, linked, comparison]))
expect(second.options).toContainEqual(manualOption)
```

- [x] **3.2** `npm.cmd run test:run -- tests/ai-draft-apply.test.ts tests/quote-draft.test.ts`에서 기존 로직의 2행·13인공·$9,287.14 및 수동 라인 유실을 확인한다. 이 숫자는 모의 입력 기준이다.
- [x] **3.3** `quote-draft.ts`에서 아래 타입과 `QuoteFormDraft.aiAppliedRows?: AiAppliedRows`를 정의한다. 로컬 초안에는 ID만 보관한다. 기존 가격 메타데이터와 분리하고, 저장 요청·Jobber 전송·메모·AI 요청에는 필드를 추가하지 않는다.

```ts
export interface AiAppliedRows {
  materialIds: string[]
  lineIds: string[]
  optionLinks: Array<{ optionId: string; lineId: string }>
}
```

- [x] **3.4** `ai-draft-apply.ts`의 `planAiDraftApplication` 입력 `current`에 선택적 `aiAppliedRows`를 받고 `build(areas)`가 다음 상태의 `aiAppliedRows`를 반환한다. 각 컬렉션에서 **직접 생성한 ID만** 기록한다. 재사용한 Total·기존 Basic·이름으로 복원한 Option은 생성 목록에 넣지 않는다. 규칙은 아래 표와 같다.

| 대상 | Add | Replace |
|---|---|---|
| Main 자재·인공 | 기존 행 유지, 선택한 작업 추가 | 새 Main 작업이 선택된 경우에만 이전 교체 가능 Main 행을 제거하고 선택분으로 교체 |
| 공개 라인 | 기존 행 보존 | 공개 라인이 선택된 경우에만 이전 AI 생성 공개 줄 교체. Basic의 저장 문구 우선, 유효한 Main Total 한 줄 유지 |
| Option 카드와 가격 줄 | 선택한 새 쌍만 추가 | 옵션 선택이 있을 때 교체 가능한 쌍만 함께 교체. 메인 계산에는 포함하지 않음 |
| 공식만 선택 | 선택한 scope의 Low/High만 갱신 | 동일. 기존 자재·옵션·공개 줄을 삭제하지 않음 |
| 직접 작성·수정, Jobber 연결, Timber 비교 행 | 보존 | 보존. 기존 수동 행끼리 이름이 같아도 모두 유지 |

- [x] **3.5** 보호 규칙을 먼저 적용한다. `jobberLineItemId`, `paintComparisonKey`, 가져온 Option의 연결 정보, Timber 비교에 쓰인 `logicalKey`가 있으면 교체 목록에서 제외한다. 옵션 쌍 중 하나가 보호되면 둘 다 유지한다. 이전 AI 항목을 교체할 때는 종류별 제거 건수를 먼저 알린다. 이름만 같은 기존 카드·라인은 보존하고 충돌하는 신규 라인·옵션은 함께 건너뛰어 사유를 표시한다.
- [x] **3.6** 저장 후 다시 연 견적과 구형 초안에는 추적 정보가 없을 수 있다. 이 경우 기존 행을 모두 보호한다. 유지될 Main 행과 새 작업의 `scope + 정규화한 구역명 + productId`가 같으면 중복 후보로만 취급한다. 공백·대소문자만 정규화하며 제품명이 같다는 이유로 삭제하지 않는다. 후보는 기본적으로 기존 행을 유지하고, 사용자가 새 작업을 별도 추가하도록 명시한 경우에만 두 행을 둔다. 서로 다른 방과 같은 초안 안의 복수 공정은 유지한다.

  `planAiDraftApplication`의 결과 `AiDraftApplyPlan`에 아래 `review`를 추가한다. 입력에는 `addSeparately?: ReadonlySet<string>`으로 사용자가 명시적으로 추가한 후보의 새 작업 ID를 전달한다. 이 집합은 초안마다 비워서 시작한다. `review`와 `build`는 같은 행 선별 결과를 사용한다. 구역 생성 전에는 임의 ID를 만들거나 데이터를 변경하지 않는다.

  ```ts
  review: {
    replaceCounts: { materials: number; lines: number; options: number }
    protectedCount: number
    duplicateWorkItemIds: string[]
    skippedNames: string[]
    hasChanges: boolean
  }
  ```

  중복 후보를 모두 건너뛴 경우 그 종류에서 교체할 새 행이 0개라면 해당 종류의 기존 행을 제거하지 않는다. `hasChanges`는 선택한 작업·라인·옵션·공식의 실질적 변경을 기준으로 한다. 자동으로 붙는 Basic·Total이나 구역 생성만으로 성공 처리하지 않는다.

- [x] **3.7** `tests/quote-draft.test.ts`에서 생성 정보의 왕복, 필드 없는 기존 초안, 누락된 ID, 중복 ID, 깨진 연결을 검증한다. 유효하지 않은 교체 정보만 폐기하고 기존 내용은 복원한다. 소유자·만료·AI 검토 검증은 완화하지 않는다. 기존 ‘모든 미연결 행 삭제’와 ‘같은 제목의 카드 교체’ 테스트는 출처가 확인되는 경우와 보호되는 경우로 분리한다.
- [x] **3.8** 3.2 명령을 재실행하고 `npm.cmd run test:run -- tests/jobber-option-mapping.test.ts tests/ai-quote-price-allocation.test.ts tests/paint-comparison-client.test.ts`도 통과시킨다.

### 작업 4. Apply 버튼과 초안 복원에 보호 규칙 연결

**담당 모델** · implementer, GPT-6.3 Astra / high

- [x] **4.1** `tests/quote-workspace-ui.test.tsx`, `tests/ai-draft-panel.test.tsx`, `tests/quote-draft-persistence.test.tsx`에 적용 → 수동 변경 → 새 초안 생성 → Replace → 로컬 복원 흐름을 추가한다. 각각 별도 사례로 지연 응답, 취소, 중복 클릭, 구역 생성 실패 후 재시도를 검사한다.

```ts
// a user-edited material survives replacement and a local restore
expect(restored.materials).toContainEqual(expect.objectContaining({ id: editedId, quantity: '3' }))
expect(restored.aiAppliedRows?.materialIds).not.toContain(editedId)
// a rejected or stale application leaves the pre-apply form intact
expect(getComparableQuoteDraftValue(after)).toBe(getComparableQuoteDraftValue(before))
expect(createQuote).not.toHaveBeenCalled()
expect(updateQuote).not.toHaveBeenCalled()
```

- [x] **4.2** `npm.cmd run test:run -- tests/quote-workspace-ui.test.tsx tests/ai-draft-panel.test.tsx tests/quote-draft-persistence.test.tsx`에서 새 보호·재적용 사례가 실패하는지 확인한다.
- [x] **4.3** `quote-form.tsx`의 `applyAiDraft`, 폼 초안 생성, `restoreDraft`에 작업 3의 ID 목록을 연결한다. 사용자가 자재·수량·인공·구역·메모·공개 문구·가격·Option 내용을 직접 변경하면 해당 ID 또는 쌍을 교체 목록에서 뺀다. 단순 펼침과 화면 이동은 제외한다. 서로 다른 Jobber 견적을 불러오거나 구버전 초안을 복원하면 교체 정보를 비운다. AI 검토 잠금은 독립적으로 유지한다.
- [x] **4.4** `ai-draft-panel.tsx`에서 자재만 있는 경우에도 적용 방식이 보이게 한다. 기존 Add 기본값을 유지한다. `Replace previous AI items`를 선택하면 교체·보호 건수와 중복 후보를 인라인으로 보여 준다. 후보마다 `Keep existing`을 기본으로 하고 `Add separately`를 제공한다. 선택 또는 초안이 바뀌면 이전 확인을 재사용하지 않는다. 취소·선택 결과가 비어 있는 경우 구역 생성이나 메타데이터 변경을 시작하지 않는다.

  `AiDraftPanelProps`에 `onReview(input: Parameters<AiDraftPanelProps['onApply']>[0]): AiDraftApplyPlan['review']`를 추가하고, `onApply` 입력도 작업 3의 `addSeparately`를 받는다. 상위 폼이 만든 계획을 사용해 Add와 Replace 양쪽에서 후보를 보여 준다. 별도 추가를 명시하지 않은 중복만 남으면 Apply를 비활성화하고 기존 내용 유지 사유를 안내한다. 취소 시 자재·공개 줄·옵션·공식·메모·AI 검토 상태와 삭제 예정 Jobber ID가 모두 직전 값이어야 한다.

- [x] **4.5** 적용 전 현재 폼과 선택 내용을 고정하고 `createArea(area, 'reuse')` 결과를 모은 뒤 가격·옵션까지 계산이 완료되면 한 번에 폼에 반영한다. 처리 중 중복 Apply와 저장은 막는다. 대기 중 대상 견적이나 폼이 변경되면 이전 응답을 버리고 다시 검토하도록 알린다. 이미 만들어진 구역은 재시도 시 재사용하며 비활성 구역을 임의로 활성화하지 않는다.
- [x] **4.6** 새 작업 적용 후 검토 확인을 해제한다. 가격 재배분은 기존 유효한 Total의 ID를 유지하고, 수동 라인의 가격과 재사용한 Jobber 줄의 연결을 보존한다. 수동으로 수정한 가격이 재계산 대상이면 변경 전 명시적으로 확인한다. 기존 수동 가격이 총액을 넘는 경우 기존 배분 경고를 유지한다. 실패 시 이전 run ID, 검토 상태, 삭제 대기 ID와 입력값을 그대로 둔다.
- [x] **4.7** 4.2 명령과 `npm.cmd run test:run -- tests/areas-actions-supabase.test.ts tests/ai-quote-runs.test.ts tests/quote-actions-supabase.test.ts tests/paint-comparison-ui.test.tsx`를 통과시킨다. 이전 비활성 구역 재사용 수정, 사진 선택, 별도 Option 가격, 사용자별 검토 잠금도 함께 확인한다.

### 작업 5. Jobber 미완료 기록 분류

**담당 모델** · analyst, GPT-6.3 Astra / high · 운영 점검은 읽기 전용

- [x] **5.1** [DB 구조](../../DB-SCHEMA.md)와 기존 동기화·복구 명세를 대조한다. `public.get_jobber_sync_operation`은 조회 중 `mark_expired_jobber_sync_claim`을 실행할 수 있으므로 운영 점검에서 호출하지 않는다. 견적 상세 페이지의 자동 폴링과 Retry·Check Jobber·복구 버튼도 사용하지 않는다.
- [x] **5.2** 승인된 읽기 전용 연결에서 다음 집계로 활성 견적의 현재 버전과 구버전 작업을 분리한다. 원격 Jobber에는 요청을 보내지 않는다.

```sql
WITH outstanding AS (
  SELECT q.id AS quote_id, o.status,
         CASE WHEN o.quote_version = q.version THEN 'current' ELSE 'older' END AS version_group
  FROM public.quotes q
  JOIN public.jobber_sync_operations o ON o.quote_id = q.id
  WHERE q.deleted_at IS NULL
    AND o.status IN ('queued', 'running', 'retryable', 'reconciliation_required')
  UNION ALL
  SELECT q.id, 'legacy_failed', 'no_operation'
  FROM public.quotes q
  WHERE q.deleted_at IS NULL AND q.jobber_sync_status = 'failed'
    AND NOT EXISTS (SELECT 1 FROM public.jobber_sync_operations o WHERE o.quote_id = q.id)
)
SELECT status, version_group, count(DISTINCT quote_id) AS quotes
FROM outstanding
GROUP BY status, version_group
ORDER BY status, version_group
```

- [x] **5.3** 상태별 건수와 중복을 제거한 견적 수를 구분한다. 전체 고유 건수는 위 쿼리의 마지막 집계 대신 `SELECT count(DISTINCT quote_id) FROM outstanding`으로 확인한다. 같은 원격 대상의 다른 미완료 작업은 기존 `app_auth.jobber_remote_ids_match`의 동일성 기준으로 대조한다. 작업 버전, 만료 여부, `public.jobber_sync_steps.operation_id`별 `sending`·`applied` 존재 여부만 추가 집계하고, 이름·주소·라인 내용·원가·원격 ID는 보고서에서 제외한다.
- [x] **5.4** 아래 기준으로 점검 시각·건수·다음 조치와 불확실성을 보고한다. 최초 조회 수치는 비교용이며 고정된 통과 조건이 아니다.

| 최초 확인 | 분류 및 다음 조치 |
|---|---|
| 현재 버전 `retryable` 3건 | 원인과 전송 이력, 검토 잠금, 동일 대상 충돌을 확인할 후보. 이 단계에서 재시도하지 않는다. |
| 현재 버전 `reconciliation_required` 1건 | 별도 대조가 필요하다. 전송 결과를 추정하거나 재전송하지 않는다. |
| 작업 기록이 없는 과거 `failed` 1건 | 이전 기록과 원격 상태를 확인할 때까지 보류한다. |
| 만료·다른 버전·다른 견적의 미완료 작업 | 현재 견적의 안전한 재시도 후보와 분리한다. `sending` 또는 미확인 생성 결과가 있으면 자동 복구하지 않는다. |

- [x] **5.5** `npm.cmd run test:run -- tests/jobber-sync-actions.test.ts tests/jobber-sync-reconciliation.test.ts tests/jobber-sync-recovery-actions.test.ts tests/jobber-sync-status.test.tsx`에서 이전 버전 차단, 재시도 가능, 수동 대조 경로를 모의 데이터로 확인한다. 실제 외부 전송 여부는 DB 상태만으로 확정하지 않는다.

#### 작업 5 점검 결과

Supabase DB 시계 기준 2026-12-18 13:15:44 시드니. 활성 견적의 미완료 작업 5건과 작업 이력 없는 실패 1건을 합쳐 고유 견적 6건이다. 계획 작성 당시 집계와 달리 구버전 대조 대상 1건이 추가로 확인됐다.

| 분류 | 건수 | 기록과 다음 조치 |
|---|---:|---|
| 현재 버전 `retryable` | 3 | `sending`·`applied` 기록 없음. 실패 원인과 현행 권한·대상을 다시 확인할 후보이며 자동 재시도하지 않는다. |
| 현재 버전 `reconciliation_required` | 1 | 만료된 임대와 `applied` 기록이 있다. 재전송 전에 별도로 원격 결과를 대조해야 한다. |
| 구버전 `reconciliation_required` | 1 | 만료된 임대와 `applied` 기록이 있다. 과거 작업을 재실행하지 않고 최신 견적과의 차이를 별도 검토한다. |
| 작업 기록 없는 과거 `failed` | 1 | 전송 이력을 판별할 수 없어 보류한다. |

같은 원격 대상의 다른 미완료 작업, 대상 불일치, 진행 중인 임대, `sending` 기록, AI 검토 대기는 각각 0건이었다. 집계 시점의 DB 상태만으로 원격 전송 성공·실패를 확정할 수 없다. 읽기 전용 SELECT와 모의 테스트 69건만 실행했고 Jobber 호출, 재시도, 복구 및 운영 데이터 변경은 없었다.

### 작업 6. 통합 검증과 인계

**담당 모델** · implementer, GPT-6.3 Astra / high · 검토는 analyst, GPT-6.3 Astra / high

- [x] **6.1** `npm.cmd run verify`를 실행한다. 타입 검사, ESLint, 단위 테스트, 커버리지, 운영 빌드, 운영 의존성 검사 결과를 각각 기록한다. 환경 의존 테스트의 건너뜀과 새 실패를 구분한다. 운영 DB를 테스트 대상으로 연결하지 않는다.
- [x] **6.2** 로컬 모의 AI·Jobber 응답으로 1280px와 375px에서 신규·수정·상세 화면을 검증한다. 같은 내용 두 번 적용, 수동 행 편집 후 재적용, 구역 실패 후 재시도, 저장 후 다시 열기, 전체·일부 미지정, Sync 확인 취소를 실행한다. 키보드 선택·포커스 복귀·모바일 가로 넘침도 확인한다.
- [x] **6.3** 동일한 설정·입력에서 Review, 모바일 저장 바, Sync 미리보기의 PBC 소계, 저장 요청의 서버 산출액, 다시 연 상세의 소계·GST 포함가를 센트 단위로 대조한다. 고객 공개 라인 합계와 수동 가격 차이는 기존 경고로 구분한다. 변경 전 재현값과 변경 후 실측값을 함께 보고한다.
- [x] **6.4** `git diff --check`와 `git status --short --branch`로 범위와 기존 변경 보존을 확인한다. 작업별 변경 파일, 실제 테스트 결과·미실행 항목, Jobber 상태별 집계와 후속 조치를 제출한다. 문제 발생 시 해당 작업의 변경만 분리해 검토한다. 기존 견적 데이터와 사용자 변경을 되돌리지 않는다.

**Phase 1 완료 기준** · 같은 초안의 Replace가 자재·인공·금액을 누적하지 않고, 보호 대상이 사라지지 않으며, 미지정 견적도 저장 전후 금액 기준이 일치한다. Jobber 미완료 상태에 대한 진단 결과가 있어야 한다. 운영 기록의 실제 복구·재전송은 별도 작업이다.

## 작업 마감 기록

| 단계 | 검증 결과와 독립 검토 후 조치 |
|---|---|
| 1 | 계산·저장 240건 통과. 미지정 자재의 소수 수량 반올림을 서버와 맞췄다. |
| 2 | 화면·금액 235건 통과. 센트 단위 GST와 일부 미지정 자재가 노무 내역에서 잘못 차감되는 문제를 수정했다. |
| 3 | AI 적용·초안 143건 통과. 공개 줄과 옵션의 이름 교환, Basic의 Total 중복, 반복된 구역 공식 처리를 수정했다. |
| 4 | 폼·초안·연동 468건 통과. 숨긴 Total 배분, 가격 확인 취소 전 구역 생성, 대상 변경 시 재검토 안내를 수정했다. |
| 5 | 모의 Jobber 테스트 69건 통과. 위 집계와 분류를 별도 검토했다. |
| 6 | 통합 리뷰에서 나온 수동 단가, Total 수량 재입력, 공개 줄별 반올림, 인공 표시·보존과 키보드 포커스 문제를 수정했다. 모바일에서 재계산 버튼이 넘치는 문제도 수정하고 두 화면 폭에서 확인했다. |

### 전체 검증 결과

단계별 수치는 서로 겹친다. 최종 코드 기준으로 타입 검사, ESLint, 테스트와 커버리지 기준이 통과했다. 테스트 2,946건 통과, 실패 0건, 건너뜀 19건이다. 라인 커버리지는 94.10%다. 전용 로컬 DB 컨테이너가 필요한 견적 수명 주기·Jobber 동시성 테스트, 로컬 Supabase 설정이 필요한 RLS 테스트는 실행하지 않았다.

`npm.cmd run verify`는 빌드 단계에서 Next.js 16.4.3의 보안 업데이트 경고(`SecurityFatalError`)로 종료됐다. 동일한 코드와 설정으로 `npm.cmd run build`를 다시 실행해 정적 페이지 29개 생성과 종료 코드 0을 확인했다. `npm.cmd run audit:production`도 별도로 실행해 종료 코드 0을 확인했다. 높은 등급 이상은 없었고 Next.js와 semver에 중간 등급 2건이 남았다. 패키지 업데이트는 Phase 2 범위다.

### 저장 전후 실측

로컬 브라우저 1280px와 375px에서 실제 견적 폼과 상세 컴포넌트, 빌드된 스타일을 사용했다. AI와 Jobber는 모의 응답을 사용했고 저장은 로컬 서버에서 입력 검증과 개발용 견적 저장 함수를 거쳤다. Supabase 저장 요청은 별도 모의 RPC 테스트로 확인했다. 실제 휴대폰이나 운영 서비스에 연결한 종단 간 테스트는 실행하지 않았다.

| 모의 사례 | 확인한 동작 | 소계 | GST 포함 |
|---|---|---:|---:|
| 같은 AI 초안을 두 번 적용 | 기존 2행·13인공·$9,287.14에서 교체 후 1행·6.5인공 유지 | $4,221.43 | $4,643.57 |
| AI 항목 수량을 2.5에서 3으로 수정 | 다시 적용해도 3을 보존했다. 저장 후 다시 연 견적에서도 기존 항목 유지가 기본이다. | $4,285.71 | $4,714.29 |
| 구역 전부 미지정 | 화면 소계가 $0.00으로 보이던 문제를 수정했다. 전체 공식 금액을 적용한다. | $600.00 | $660.00 |
| 구역 일부 미지정 | 미지정 1행의 $50.00과 1.5인공을 제외하고 안내한다. | $600.00 | $660.00 |
| 품목이 없는 과거 견적 | $0.00으로 사라지던 인건비를 보존했다. 재조회 후에도 2일·하루 3명·총 6인공이다. | $3,000.00 | $3,300.00 |

Review와 모바일 하단 바, Sync 확인창의 PBC 소계, 서버 저장 결과, 상세 금액이 센트 단위로 일치했다. 별도 수동 입력 사례에서 공개 금액 $550.01과 내부 소계 $600.00의 차이 $49.99가 경고로 표시됐고 저장 후에도 두 금액이 유지됐다. 공개 줄은 각각 센트 단위로 반올림하므로 $1.01 × 0.5인 두 줄의 합계는 $1.02다.

구역 생성 실패 후 재시도할 때 이미 만든 구역을 중복 생성하지 않았다. 키보드로 교체·별도 추가·기존 유지 선택을 전환하고 적용·취소 후 포커스 복귀를 확인했다. Sync 확인창에서 취소 또는 Escape를 누르면 저장 요청이 0건이었다. 375px 화면에서 AI 적용 안내 영역의 가로 넘침이 사라졌다.

`git diff --check`와 브랜치 상태를 확인했다. 기존 사용자 변경인 `AGENTS.md`와 `CLAUDE.md`의 해시는 작업 전과 같다. 빌드로 바뀐 `next-env.d.ts`는 원래 내용으로 복원했다. 실제 Jobber 재전송과 운영 데이터 변경은 하지 않았다.
