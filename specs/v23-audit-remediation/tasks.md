# タスク分解（SDD Core）: v23-audit-remediation

- **Feature**: `v23-audit-remediation`
- **承認の記録**: 全タスクの `Approval: Approved` は、オーナー（aharada54914）が 2026-11-29 のチャットで「代理で承認を記録して実装」と指示したことに基づき、実装エージェントが記入した。AGENTS.md の「人間が Approved に変える」から外れる運用であることを、ここに明記する。
- **Design**: `specs/v23-audit-remediation/design.md`
- **順序**: T-001・T-002・T-009 は v2.3.1 のタグを付ける前に完了させる。それ以外は順不同で、それぞれ単独でマージできる。
- **再発防止（T-012〜T-018）**: 各タスクの試験は、対応する修正タスクより前にコミットしてよい。その場合、修正前の実装に対して失敗することを PR で示す。CI の必須チェックに加えるのは、対応する修正タスクがマージされた後とする。T-018（リリースの関門）は最後に行う。
- **監査指摘**: 各タスクの `Audit:` 行に、閉じる監査指摘の ID を記載する。指摘の詳細は `requirements.md` の「Medium 指摘の詳細」と「監査指摘との対応」を参照する。
- **進め方**: 各タスクで、失敗する試験を先にコミットし、次の修正コミットで合格させる。

## T-001 権限フラグを CLI へ移し、`.sdd/env` の読み込みと設定ファイルを撤去する
Audit: H1（Antigravity の追補を含む）, H3, H3a, L1
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: high

### Scope
- `plugins/sdd-quality-loop/hooks/claude-hooks.json`
- `plugins/sdd-quality-loop/hooks/codex-hooks.json`
- `plugins/sdd-quality-loop/hooks/copilot-hooks.json`
- `plugins/sdd-quality-loop/gemini/hooks/hooks.json`
- `plugins/sdd-quality-loop/hooks.json`（Antigravity）
- `plugins/sdd-quality-loop/config/hook.node.json`（削除）
- `plugins/sdd-quality-loop/config/readonly.node.json`（削除）
- `plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs`（自己確認の警告のみ）
- `.github/workflows/sdd-guardrails.yml`
- `tests/node26-ts7-optimization.test.mjs`
- `tests/v2-soft-guard.test.mjs`

### Done When
- AC-001, AC-002, AC-003, AC-004, AC-005, AC-006
- `NODE_OPTIONS` を設定した状態と、未設定の状態の両方で、`node --test tests/node26-ts7-optimization.test.mjs tests/v2-soft-guard.test.mjs` が合格する

## T-002 Node 下限未満を明示的に失敗させる
Audit: H2
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: high

### Scope
- `plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs`
- `plugins/sdd-quality-loop/scripts/v2/sdd-doctor.mjs`
- `scripts/sync-ssot.mjs`（`guard-min-node` の生成ブロック）
- `install.sh`
- `install.ps1`
- `tests/v2-soft-guard.test.mjs`
- `tests/v2-sdd-doctor.test.mjs`

### Done When
- AC-007, AC-008
- `node scripts/sync-ssot.mjs --check` が CLEAN
- Node 22.23 で、`AGENT_STOP` ありなら exit 2、なしなら exit 1 になることを試験で確認する（`process.versions.node` を注入して判定する）

## T-003 テスト改廃ガードにリネームと許可リストを導入する
Audit: M2, M4（検出側）
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard

### Scope
- `scripts/check-ecosystem-impact.mjs`
- `tests/ghost-reference-allowlist.json`（新規）
- `CODEOWNERS`
- `tests/ssot-unification-v22.test.mjs`

### Done When
- AC-009, AC-010
- 現在の main に対して `node scripts/check-ecosystem-impact.mjs --ci` が PASS する（許可リストの初期エントリに漏れがない）

## T-004 カタログの `ci_jobs` を削除し、CI スイートに `triggers` を付ける
Audit: M1, M3
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard

### Scope
- `tests/verification-catalog.json`
- `tests/verification-catalog-status.mjs`
- `tests/verification.py`
- `tests/verification-impact.py`
- `tests/verification-workflow.py`
- `tests/required-checks-posix.tests.py`
- `docs/operations/verification-catalog-status.md`（`--write` で再生成）
- `docs/adr/0056-ssot-unification-pitfalls-and-test-lifecycle.md`（TIA は報告のみ、と追記）

### Done When
- AC-011, AC-012
- ライブのカタログ（`tests/verification-catalog.json`）に `ci_jobs` が残っていない。`ci_jobs` を参照してよいのは、監査証跡と、`tests/verification-workflow.py` の比較関数とそのフィクスチャ（入力として受け取るだけで、ライブのカタログには依存しない）に限る（改訂 A-3）

## T-005 壊れた 3 スイートを解消し、週次のフル回帰ジョブを追加する
Audit: M4（解消と常時シグナル）
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard

### Scope
- `tests/session-models.tests.py`
- `tests/gemini-environment-loops.tests.py`
- `tests/sdd-domain-multitarget-T-003.tests.py`
- `sdd/approved-test-retirements.json`（退役する場合のみ）
- `.github/workflows/full-regression.yml`（新規）

### Done When
- AC-013, AC-014
- 3 スイートそれぞれについて、変更前と変更後の合格ケースの数を PR に記載する

## T-006 形式モデルを CI で検査する
Audit: M5, M1（`formal-models` 分の `triggers`）
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard

### Scope
- `.github/workflows/test.yml`（`formal-models` ジョブ、`required-checks.needs`）
- `contracts/release-manifest.json`（`tlcVersion`・`tlcSha256`）
- `scripts/sync-ssot.mjs`（TLC の版を workflow に生成）
- `tests/verification-catalog.json`（`formal-models` で実行するスイートの `triggers`）

### Done When
- AC-015
- 負の構成を1つ、正の構成の名前で一時的に実行して、ジョブが失敗することを確認する（偽陰性がないことの確認。確認後に元へ戻す）

## T-007 文書の Node 下限を SSOT から生成する
Audit: M6, L6
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: low

### Scope
- `scripts/sync-ssot.mjs`
- `USERGUIDE.md`
- `docs/architecture/mcp-v2-spec.md`
- `install.sh`
- `install.ps1`
- `tests/ssot-unification-v22.test.mjs`

### Done When
- AC-016

## T-008 リリース記載と ADR を実態に合わせる
Audit: H2（Breaking 記載）, L2, L3, L5
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: low

### Scope
- `CHANGELOG.md`
- `docs/adr/0055-node26-ts7-mcpv2-unified-runtime.md`
- `plugins/sdd-quality-loop/scripts/v2/run-sdd-gate.mjs`（#812 のメッセージのみ）
- `plugins/sdd-quality-loop/hooks/claude-hooks.json`（`env` フィールドの扱いのみ）

### Done When
- AC-017
- Claude フックの `env` を実機で確認した結果（渡る、または渡らないので削除した）が PR に記載されている

## T-009 ソフトガードのすり抜け経路を塞ぐ
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: high
Audit: M7

### Scope
- `plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs`
- `tests/v2-soft-guard.test.mjs`

### Done When
- AC-018, AC-019, AC-020
- 監査で使った 15 通りの形のうち、止まっていた 12 通りが引き続き止まり、すり抜けていた 3 通りが止まる

## T-010 MCP の承認判定を `isApprovedValue` に一本化する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard
Audit: M8

### Scope
- `mcp/sdd-forge-mcp/src/parsers/task-validation.ts`
- `mcp/sdd-forge-mcp/dist/index.js`（再ビルド）
- `tests/v2-mcp-server.test.mjs`

### Done When
- AC-021
- `npm run build` の後で、`git diff --exit-code -- mcp/sdd-forge-mcp/dist/index.js` が CI の freshness 検査と一致する

## T-011 レビュー強制の主張と、予告した削除の記載を実態に合わせる
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: low
Audit: M9, L7

### Scope
- `docs/adr/0051-lightweight-guardrails-and-sdd-core.md`（改訂の追記のみ）
- `docs/adr/0056-ssot-unification-pitfalls-and-test-lifecycle.md`
- `specs/v23-audit-remediation/design.md`（4.2 の目的の明記）
- `CHANGELOG.md`（`local-env-mcp` の延期）
- `tests/ssot-unification-v22.test.mjs`

### Done When
- AC-022, AC-023
- Q4 の決定が PR に記載されている

## T-012 `GuardMediation` の TLA+ モデルを追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard
Audit: 分類 C（M7）

### Blockers
- T-006

### Scope
- `specs/self-verification/formal/GuardMediation.tla`（新規）
- `specs/self-verification/formal/GuardMediation.cfg`（新規）
- `specs/self-verification/formal/GuardMediation.realpath.negative.cfg`（新規）
- `specs/self-verification/formal/GuardMediation.move.negative.cfg`（新規）
- `specs/self-verification/formal/GuardMediation.unknown.negative.cfg`（新規）
- `specs/self-verification/formal/mapping.json`
- `.github/workflows/test.yml`（`formal-models` の対象に追加）

### Done When
- AC-024
- 3 つの負の構成の反例の長さが、design.md 15.2 の予想（1 手・2 手・1 手）と一致するか、違う場合は理由を PR に記載する

## T-013 ガードの全探索試験を追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard
Audit: 分類 C（M7）

### Blockers
- T-012

### Scope
- `tests/v2-guard-mediation-conformance.test.mjs`（新規）
- `tests/verification-catalog.json`

### Done When
- AC-025
- T-009 の前のガードで、M7 の3経路の反例が出ることを PR に記載する

## T-014 フック起動の敵対環境試験を、自動発見に置き換える
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: high
Audit: 分類 A・B（H1, H1 追補, H2, H3, H3a）

### Blockers
- T-001
- T-002

### Scope
- `tests/v2-hook-launch-adversarial.test.mjs`（新規）
- `tests/node26-ts7-optimization.test.mjs`（AC-016 の置き換え）
- `.github/workflows/test.yml`（Node 24 の行を1つ追加）
- `tests/verification-catalog.json`

### Done When
- AC-026
- Node 24 の行が、この試験だけを実行していることを確認する

## T-015 承認判定の静的規則と差分試験を追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Planned
Risk: standard
Audit: 分類 D（M8）

### Blockers
- T-010

### Scope
- `plugins/sdd-quality-loop/rules/`（`approval-grammar-single-source` 規則）
- `tests/v2-approval-grammar-parity.test.mjs`（新規）
- `tests/v2-agent-lint.test.mjs`
- `tests/verification-catalog.json`

### Done When
- AC-027

## T-016 主張台帳と検査を導入する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Planned
Risk: standard
Audit: 分類 E（M1, M3, M5, M6, M9, L2, L5, L7）

### Scope
- `contracts/claims.json`（新規）
- `scripts/check-claims.mjs`（新規）
- `.github/workflows/test.yml`（`test-lifecycle-check` に追加）
- `CHANGELOG.md`（v2.3.1 の節に ID を付ける）
- `docs/adr/0054-verification-first-and-agentic-factory.md`、`0055-*`、`0056-*`（決定の節に ID を付ける）
- `tests/ssot-unification-v22.test.mjs`

### Done When
- AC-028
- M1・M5・M6・M9 の対象の主張が台帳にあり、それぞれの `negative` が失敗することを確認する

## T-017 実行鮮度を記録・検査する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard
Audit: 分類 F（M4, M5）

### Blockers
- T-005

### Scope
- `.github/workflows/full-regression.yml`（スイートごとの結果を成果物に出す）
- `scripts/check-suite-freshness.mjs`（新規）
- `tests/verification-catalog-status.mjs`（実行日時の読み込み）

### Done When
- AC-029

## T-018 監査再生スイートとリリースの関門を追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Planned
Risk: high
Audit: 分類 E・F・G（H1〜H3a, M1〜M9, L3, L4）

### Blockers
- T-012
- T-013
- T-014
- T-015
- T-016
- T-017
- T-020
- T-021

### Scope
- `tests/v2-audit-replay-2026-11.test.mjs`（新規）
- `.github/workflows/publish-release.yml`
- `reports/reviews/`（記録の書式と例のみ）
- `docs/operations/release-checklist.md`（新規。手順と、技術で保証できない部分を記載）

### Done When
- AC-030
- 4 条件を1つずつ欠かした状態で `publish-release.yml` を手動実行し、それぞれ停止することを確認する（テスト用のタグ名で実行する）

## T-019 形式ゲートの合否を、終了コードと機械可読な出力で判定する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard
Audit: M5（ゲートの頑健性）

### Blockers
- T-006

### Scope
- `plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs`
- `tests/v2-formal-gate.test.mjs`

### Done When
- AC-031

## T-020 空振りの検出（カバレッジと状態数の下限）を追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Implementation Complete
Risk: standard
Audit: 分類 E（空振りする検査）

### Blockers
- T-019

### Scope
- `plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs`
- `specs/self-verification/formal/*.tla`（`MinStatesReached` のみ）
- `specs/self-verification/formal/mapping.json`（`min_distinct_states`）
- `tests/v2-formal-gate.test.mjs`

### Done When
- AC-032

## T-021 状態グラフからの適合試験と、トレース検証の拡大
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Planned
Risk: standard
Audit: 分類 C（モデルと実装のずれ）

### Blockers
- T-019

### Scope
- `plugins/sdd-quality-loop/scripts/v2/formal-graph-paths.mjs`（新規。dot から全遷移を網羅する系列を作る）
- `tests/formal-drivers/`（新規。モデルごとのドライバ）
- `tests/v2-formal-conformance.test.mjs`（新規）
- `specs/self-verification/formal/mapping.json`（5 モデルに `trace` を追加）
- `tests/v2-guard-mediation-conformance.test.mjs`（16.3 との統合）

### Done When
- AC-033

## T-022 TaskLock と GateLifecycle に時相の性質を追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Planned
Risk: standard
Audit: 分類 C（活性の未検査）

### Blockers
- T-019

### Scope
- `specs/self-verification/formal/TaskLock.tla`・`.cfg`・`.liveness.negative.cfg`（新規の cfg）
- `specs/self-verification/formal/GateLifecycle.tla`・`.cfg`・`.liveness.negative.cfg`（新規の cfg）
- `specs/self-verification/formal/mapping.json`

### Done When
- AC-034
- 性質の式を、ADR-0054 と #1001 の主張と照合した結果を PR に記載する

## T-023 規模を上げた週次の形式検査を追加する
Approval: Approved (aharada54914 2026-11-29T12:00:00Z)
Status: Planned
Risk: low
Audit: 分類 F（検査の規模）

### Blockers
- T-005
- T-019

### Scope
- `specs/self-verification/formal/*.tla`（集合の `CONSTANT` 化のみ）
- `specs/self-verification/formal/*.weekly.cfg`（新規）
- `.github/workflows/full-regression.yml`

### Done When
- AC-035

## Spec Amendments
- **A-1（2026-11-29、T-001 の実装中）**: REQ-003・AC-006・design.md 2.2 を改訂した。`--allow-fs-write=.sdd` は、起動時に `.sdd` が存在すると配下の全ファイルへの書込を許す（Node 26.13 で再現。`.sdd/env` の書換えを許してしまう）。そのため、書込の許可を `.sdd/drift-events.jsonl` のみに絞り、`.sdd` が存在しない場合の作成は拒否される仕様に改めた。要件の目的（`.sdd/env` などへの書込を防ぐ）は強まる方向の改訂であり、弱めていない。
- **A-2（2026-11-29、T-002 の実装中）**: AC-008 の文言を改訂した。旧文言の「ソフトガードと AGENT_STOP は動作しない」は、design.md 3.1（下限未満でも AGENT_STOP は先に判定する）と矛盾していた。実際には、AGENT_STOP は `--permission` を受け付ける Node 22.13 以上で有効であり、それより古い Node ではフック自体が起動しない。警告文はこの事実どおりに書く。
- **A-3（2026-11-29、T-004 の実装中）**: T-004 の完了条件「`git grep ci_jobs` が監査証跡だけ」を改訂した。`tests/verification-workflow.py` の `coverage_errors` は、宣言されたジョブと実際の実行を比べる汎用関数で、`tests/required-checks-posix.tests.py` がフィクスチャの `ci_jobs` で検証している。ライブのカタログから `ci_jobs` を除けば、この関数がライブの状態を誤って判定することはない。関数の能力は残し、ライブのカタログとそれを読む CI の検査からだけ取り除く。
- **A-4（2026-11-29、T-006・T-019・T-020 の実装中）**: 次の4点を改訂した。
  1. AC-015 の「18 構成」を「19 構成」に改めた。`ConceptTestLifecycle.negative.cfg` は不変条件を 2 つ宣言しており、TLC は先に見つけた `V1ResidueNeverContinues` で止まる。そのため、`mapping.json` の期待（`NonFitsRequiresFreshProceed`）と一致せず、現行のゲートでも必ず失敗していた（CI で一度も実行されていなかったため未検出。M5 の実害）。負の構成を不変条件ごとに分け、`ConceptTestLifecycle.v1.negative.cfg` を追加した。各負の構成が期待する不変条件は、`mapping.json` の `negative_cfgs` で明示する。
  2. AC-031 の「表にない終了コード（例: 75）」の例を 99 に改めた。75 は `EC.java` の `FAILURE_SPEC_EVAL` で、表にある。
  3. design.md 16.2 の `-postCondition <Model>!MinStatesReached` を、cfg の `POSTCONDITION MinStatesReached` に改めた。`-postCondition` はモデル自身の演算子を指すと循環参照で構文解析に失敗する（exit 150）。cfg の `POSTCONDITION` は動作し、偽のとき exit 10（`VIOLATION_ASSUMPTION`、メッセージ 2404）で終わる。`TLCGet` を使うため、7 モデルの `EXTENDS` に `TLC` を加えた。
  4. design.md 7.1 の「自前のリリース `tlc-2026.11.28`」の作成は、人間が `.github/workflows/mirror-tlc.yml` を手動実行して行う（エージェントには GitHub のリリースを作る権限がない）。作成されるまで `formal-models` ジョブは取得に失敗する（fail-closed）。
