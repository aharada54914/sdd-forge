# 要件定義（SDD Core）: v23-audit-remediation

- **Feature**: `v23-audit-remediation`
- **Risk**: `high`（フックの権限境界、承認済み仕様ガード、CI 必須ジョブ、リリース記載を変更するため）
- **ADR**: `docs/adr/0055-node26-ts7-mcpv2-unified-runtime.md`（REQ-007 を改訂）、`docs/adr/0056-ssot-unification-pitfalls-and-test-lifecycle.md`（テスト改廃の対象を拡張）
- **Source**: リリース監査 v2.0.0→v2.3.0（2026-11-29、プロジェクト文書 `claude/audit-v2.1.5-v2.3.0.md`。第1部は v2.1.5→v2.3.0、第2部は v2.0.0→v2.1.5）
- **Target Base**: `main` `7af983bab`（`v2.3.0` のタグは 76949c2df に付与済み）
- **Target Release**: `v2.3.1`

## 目的

v2.0.0〜v2.3.0 の CHANGELOG と ADR（0051・0054・0055・0056）が約束した挙動を、実装を直して成立させる。作り直すのではなく、監査で再現した不一致だけを最小の変更で閉じる。T-001・T-002・T-009 は v2.3.1 の前提条件とする。

あわせて、同じ種類の不具合が再発しないための保証を置く（「再発防止」の節、REQ-016〜REQ-022）。保証の手段は、次の3つを使い分ける。

- TLA+ で設計の不変条件を検査する。
- TLA+ と同じ操作の語彙を使う実装の全探索試験で、設計と実装のずれを検出する。
- CI で強制するプロセスで、主張と実態の乖離を防ぐ。

技術で保証できない部分は、そのことを明記する。

## 背景（監査で再現した事実）

監査の指摘 ID（H＝High、M＝Medium、L＝Low）をそのまま使う。指摘と要件・受入基準・タスクの対応は、次の「監査指摘との対応」を参照する。

- **H1**: `NODE_OPTIONS` が1つでも設定されていると、Node 26.13 は `--config-file` の `nodeOptions` を全て無視する。このとき `hook.node.json` と `readonly.node.json` の権限は効かない。CI ランナーには `NODE_OPTIONS` がないので、AC-016（node26-ts7-mcpv2-optimization）の試験はこの状態を検出できない。
- **H2**: Node 22 では `--config-file` が `bad option`（exit 9）になる。ホストはこれを非ブロッキングのエラーとして扱い、`AGENT_STOP` を含むガードが働かない。インストーラは警告だけ出して導入を続ける。v2.2.0 は Node 20 以上で動いていたが、CHANGELOG v2.3.0 に Breaking 節がない。
- **H3**: フックは `--env-file-if-exists=.sdd/env` を付けて起動する。リポジトリ内の `.sdd/env` に `NODE_OPTIONS=--import=./x.mjs` を書くと、ツール呼び出しのたびに任意コードが実行される。
- **H3a**（仕様作成時に追加で再現）: `.sdd/env` に `SDD_ALLOW_SPEC_EDIT=1` を書くと、`strict` モードの承認済み仕様ガードが解除される。エージェントは Write ツールで `.sdd/env` を作成でき、ガードはこれを止めない。
- **H1 追補**（第2部で判明）: Antigravity のフック `plugins/sdd-quality-loop/hooks.json` は、権限フラグを一切付けずにガードを起動する。
- **M1〜M9**: 次の「Medium 指摘の詳細」に記載する。M1〜M6 は第1部（v2.1.5→v2.3.0）、M7〜M9 は第2部（v2.0.0→v2.1.5）の指摘である。
- **L1〜L8**: 書込許可の範囲（L1）、Claude フックの `env` フィールド（L2）、CHANGELOG に記載のないテスト退役（L3）、`GateAuditBinding` の独立性（L4）、#812 の古いエラー文言（L5）、インストーラ内の古いコメント（L6）、`local-env-mcp` の削除予定の未実施（L7）、検証できないトークン削減率（L8）。

## Medium 指摘の詳細

Medium は、直接の侵害にはつながらないが、品質ゲートが「検査した」という誤った安心を出す指摘である。どれも CHANGELOG または ADR（0051・0054・0056）の主張と食い違う。放置すると、H 系と同じ種類の不具合が再び入っても気づけない。

### M1 TIA（影響範囲分析）が機能していない

- **事実**: `tests/verification-catalog.json` の 348 スイートのうち、`triggers` を定義したものは 0 件。そのため `check-ecosystem-impact.mjs` は、変更ファイルが 61 件あっても「0 impacted suite(s)」と報告する。
- **主張との差**: CHANGELOG v2.3.0 は、`check-ecosystem-impact.mjs` の機能として「TIA 影響範囲」を挙げている。
- **原因**: 照合の仕組みだけを実装し、照合に使うデータ（`triggers`）を投入していない。データが空でも検査は失敗しない。
- **対応**: REQ-007。CI で実行する 27 スイートに `triggers` を付け、空なら `verification-catalog-status --check` を失敗させる（AC-011）。`run-sdd-gate.mjs` の変更で影響スイートが1件以上出ることを試験で固定する（AC-012）。タスクは T-004（`formal-models` 分の `triggers` は T-006）。
- **残るリスク**: 修正後も、TIA は報告だけに使う。TIA の結果でどのテストを実行するかを決めること（テスト選別）は、本仕様の対象外とする。

### M2 テスト改廃ガードをリネームで回避できる

- **事実**: `check-ecosystem-impact.mjs` は差分の状態が `D`（削除）のものだけを検査する。`tests/concept-test.tests.py` を `attic/concept-test.py` へリネームすると、違反 0 件・exit 0 で通る（`evaluateEcosystemImpact` で再現済み）。git diff は既定でリネームを検出するので、実運用で起こり得る。
- **主張との差**: ADR-0056 は、テストの削除に `sdd/approved-test-retirements.json` の承認を必須としている。
- **原因**: 状態 `R` が「テストを消す操作」になり得ることを、検査の分岐で考慮していない。
- **対応**: REQ-005。`tests/` から `tests/` の外へのリネームを削除と同じ規則で検査し、`git diff` に `-M` を明示する（AC-009）。タスクは T-003。
- **残るリスク**: テスト内のケースを削って中身を空にする変更は、引き続き検出しない。これはコードレビューで扱う。

### M3 カタログの `ci_jobs` が実態と違う

- **事実**: カタログの 192 スイートが `ci_jobs` で「CI で実行」としているが、そのうち 170 件はどの workflow からも呼ばれていない。参照先のジョブ名（`posix-regression`・`version-gates`・`loops-routing` など）も存在しない。CI で実際に実行されるのは 348 スイート中 27 件（約 8%）である。
- **監査報告からの訂正**: `ci_jobs` が v1 の資産で、正本ではないことは #862 で既に把握されていた。`verification-catalog-status.mjs` は workflow から実行状態を算出しており、このレポートの内容は正しい。問題は、誤った値のフィールドがカタログに残り、5 ファイル（`tests/verification.py` など）が今もそれを読んでいることである。
- **原因**: #862 で正本を切り替えた後、古いフィールドを削除していない。
- **対応**: REQ-007。`ci_jobs` を削除し、読んでいる 5 ファイルを直すか、退役させる（AC-011）。タスクは T-004。
- **残るリスク**: なし。実行状態の正本は `verification-catalog-status.mjs` の1つになる。

### M4 削除済みファイルを参照して壊れたテストが 3 本残っている

- **事実**: 次の 3 スイートは、削除済みのファイルを参照して失敗する。どの CI ジョブもこれらを実行しないので、失敗が表に出ない。
  - `tests/session-models.tests.py`: `session-panelist.py` を import して起動時に失敗する。#1001 の「`confirm()` ロールバック保護」に関わるファイルで、v2.3.0 の ADR-0056 のコミットでも編集されている。
  - `tests/gemini-environment-loops.tests.py`: `check-hook-activation-handshake.py` などを参照して、10 件失敗する。
  - `tests/sdd-domain-multitarget-T-003.tests.py`: `skills/quality-gate/SKILL.md` を参照して、2 件エラーになる。
- **主張との差**: CHANGELOG v2.3.0 は「安全テスト改廃」を機能として挙げている。実装では、`check-ecosystem-impact.mjs` の `findGhostTestsReferencingDeleted` が、削除済みのファイルを参照するテストの検出を担っている。
- **原因**: ゴースト検出は「今回の差分で削除されたファイル」しか見ない。過去から残るゴーストは検出されない。さらに、テスト本文に `retired` か `existsSync` という単語があると、そのテストは検出の対象から外れる（347 本中 29 本）。根本には、カタログの 92% のスイートがどこでも定期実行されていないことがある。
- **対応**: 3 スイートの解消（REQ-008、AC-013、T-005）。単語による除外を許可リストに置き換える（REQ-006、AC-010、T-003）。全スイートを週1回実行する常時シグナルを追加する（REQ-008、AC-014、T-005）。
- **残るリスク**: 週次ジョブは `required-checks` に含めない。ゴーストが入ってから見つかるまで、最大 1 週間かかる。

### M5 TLA+ モデルが CI で一度も検査されていない

- **事実**: どの workflow も Java と `tla2tools.jar` を導入しておらず、`tests/v2-formal-gate.test.mjs` は実行器をすべてモックしている。2026-11-29 に TLC 1.7.4 で 7 モデル 18 構成を実行したところ、正の構成は全て合格し、負の構成は全て不変条件違反を検出した（状態数は 5〜104）。
- **主張との差**: ADR-0054 の決定 1 は、`TaskLock.tla` と `GateLifecycle.tla` を「本体 CI で常時検証する」と定めている。CHANGELOG v2.3.0（#998・#1001）も、TLA+ の自己検証モデルを追加したと述べている。
- **原因**: 形式ゲート（`run-formal-gate.mjs`）の配線は試験したが、本物の TLC を動かす実行環境を CI に用意していない。
- **対応**: REQ-009。固定版の TLC（SHA-256 で検証）で 19 構成を検査する（A-4） `formal-models` ジョブを追加し、`required-checks` に含める（AC-015）。タスクは T-006。
- **残るリスク**: TLC が検査するのは抽象モデルである。モデルと実装の対応（トレース）が正しいことまでは保証しない。

### M6 USERGUIDE の Node 要件が現行と正反対

- **事実**: `USERGUIDE.md` の L49・L76・L308 は「Node.js >= 20 LTS、`Node >= 26.13.0` 要件は撤廃済み」と書いている。現行の `contracts/release-manifest.json` は `minNodeVersion: 26.13.0` で、正反対である。`docs/architecture/mcp-v2-spec.md` も Node 20 のまま。`sync-ssot --check` は CLEAN を返す。
- **主張との差**: CHANGELOG v2.3.0（ADR-0056）は、`sync-ssot.mjs` による「文書の統一同期」と「Node.js `>=26.13.0` 統一」を述べている。
- **原因**: `sync-ssot.mjs` の生成対象に、これらの文書が入っていない。生成対象の外にある記述は検査されない。
- **対応**: REQ-010。これらの箇所を `release-manifest.json` から生成し、手で書き換えたら `sync-ssot --check` を失敗させる（AC-016）。L6 のインストーラ内コメントも同じタスクで扱う。タスクは T-007。
- **残るリスク**: 生成対象の外にある新しい文書が、同じ要件を手書きする可能性は残る。

### M7 ソフトガードの自己承認抑止に、すり抜け経路が3つある

- **事実**: v2.0.0・v2.1.0・v2.1.5・現行 main の4版で、ガードに同じ 15 通りのツールの形を与えた。次の3つは、承認を追加しても exit 0 で通った。
  1. シンボリックリンク（`alias.md → specs/demo/tasks.md`）経由の Edit。
  2. `apply_patch` の `*** Update File: staged.md` と `*** Move to: specs/demo/tasks.md`。`staged.md` には、事前に承認済みの内容を書いておく。
  3. 未知のツール名（`mcp__filesystem__write_file`、`mcp__filesystem__edit_file`）。
  直接・相対パス・`../` を含むパスの Edit、Write、replace_all、Gemini、通常の `apply_patch`、削除して追加する `apply_patch` は、すべて止まった。
- **主張との差**: CHANGELOG v2.0.0 の Layer 1 は、`Approval: Approved` と `Domain-Model-Status: Approved` の自己追加を抑止すると述べている。対象外として明記しているのは、シェル系と読み取り系のツールだけである。
- **原因**:
  - 保護対象かどうかを、入力されたパスの末尾（`tasks.md`）で判定している。
  - `parsePatchSections` は、`Move to` を空の独立したセクションとして扱う。
  - 未知のツールは、既定で許可される。
- **対応**: REQ-012。実体のパスで判定する。`Move to` は、移動先への書込として評価する。ファイルパスの引数を持つ未知のツールは、書込として評価する（AC-018〜AC-020）。タスクは T-009。
- **残るリスク**: シェル（`Bash` など）経由の編集は、引き続き検出しない（ADR-0051 の設計どおり）。

### M8 承認文法の統一（#830）を、MCP の一部の解析器が守っていない

- **事実**: `mcp/sdd-forge-mcp/src/parsers/task-validation.ts` の `isApprovedShape` は、注記を `(<id> <ISO-8601 UTC>)` の形に限定している。`Approved (owner)` と `Approved (2026-11-01 owner)` は、ゲートでは承認になり、この解析器では `approval-invalid` になる。この解析器（`parseTaskState`）は、`tools/evidence.ts`・`tools/core.ts`・`next-command.ts` が使っている。
- **主張との差**: v2.1.3 の #830 は、ゲート・判断画面・Spec Drift・MCP が同じ規則を使うと述べている。`isApprovedValue` の docstring も、`Approved (2026-11-01 owner)` を承認の例として挙げている。
- **原因**: v1 由来の MCP 解析器が、共通の `isApprovedValue` に置き換わらずに残っている。
- **対応**: REQ-013。`task-validation.ts` の判定を `isApprovedValue` に置き換え、全系統のパリティ試験を置く（AC-021）。タスクは T-010。
- **残るリスク**: なし。

### M9 「CODEOWNERS による人間レビューの強制」が、ブランチ保護で有効になっていない

- **事実**: `.github/rulesets/main.json` は `require_code_owner_review: false`、`required_approving_review_count: 1` で、管理者はバイパスできる。README と THREAT-MODEL は、v2.1.4（#850）でこの実態に合わせて書き直されている。
- **主張との差**: ADR-0051（v2.0.0）は、二者レビューを CODEOWNERS とブランチ保護に委ねると定めている。ADR-0056（v2.3.0）は、テストの退役を「`CODEOWNERS` の保護下にある `approved-test-retirements.json`」でのみ許可すると定めている。
- **原因**: v2.1.4 で README を実態に合わせたが、その後の ADR-0056 が古い前提に戻った。
- **対応**: REQ-014。Q4 で (a) か (b) を決め、ADR-0051・ADR-0056・本仕様（REQ-006 の許可リスト）を、選んだ保証の範囲に合わせる（AC-022）。タスクは T-011。
- **残るリスク**: (b) を選んだ場合、退役の承認は、PR の差分として見えることだけが保証になる。

## 再発防止

### 指摘の原因の分類

監査の指摘を、再発の原因で 7 種類に分ける。種類ごとに、保証の手段を1つ以上割り当てる。

| 分類 | 内容 | 該当する指摘 | 主な保証手段 |
|---|---|---|---|
| A 環境依存の fail-open | 試験した環境でしか成立しない | H1, H2, H1 追補 | 敵対環境の試験行列、実行時の自己証明 |
| B 信頼境界の取り違え | リポジトリが制御する入力が、特権の設定に流れ込む | H3, H3a | 信頼境界の目録と静的検査 |
| C 仲介の網羅漏れ | ガードを通らない操作の形がある | M7 | TLA+、有界全探索の実装試験 |
| D 解析器の分岐 | 同じ入力を、系統ごとに違う規則で読む | M8 | 単一の判定関数、差分試験、静的規則 |
| E 主張と検査の乖離 | CHANGELOG や ADR の主張に、実行される検査がない。検査はあるが失敗できない | M1, M3, M5, M6, M9, L2, L5, L7 | 主張台帳、負例必須 |
| F 実行されない試験 | 試験はあるが、どこでも実行されない | M4, M5 | 実行鮮度の検査 |
| G 独立性の欠如 | 作成者と確認者が同じ | M9, L3, L4 | 独立レビューの記録（プロセスのみ） |

### 再発防止の要件

- **REQ-016（分類 C: 仲介の不変条件を TLA+ で検査する）**: 「ガードされたツールの経路では、エージェントは保護対象の承認を上げられない」を、TLA+ モデル `GuardMediation` の不変条件として定義する。M7 の各すり抜けを再現する負の構成とあわせて、`formal-models` ジョブで検査する。
- **REQ-017（分類 C: モデルと実装の対応を全探索試験で確かめる）**: `GuardMediation` と同じ操作の語彙（アクション）を、実際の `sdd-soft-guard.mjs` と一時ディレクトリのファイルシステムに対して、長さ 3 以下の全系列で実行する。各系列の後で不変条件を検査する。モデルのアクションの一覧と試験の語彙が一致していることも、CI で検査する。
- **REQ-018（分類 A・B: フック起動の敵対環境試験を、ホストの追加に追随させる）**: フック定義は、一覧を手で書かず、リポジトリから自動で発見する。発見した全ての定義を、敵対的な環境で起動して検査する。敵対的な環境とは、`NODE_OPTIONS` の設定、`.sdd/env` の設置、下限未満の Node の3つである。あわせて、フックの起動引数がプロジェクト内のファイル（`--env-file*`・`--config-file`・`--import` など）を参照しないことを、静的に検査する。
- **REQ-019（分類 D: 承認の判定を単一の関数に限定する）**: `Approval:` の値を正規表現で直接判定するコードを、`isApprovedValue` の定義以外では禁止する。禁止は、既存の ast-grep 規則（`plugins/sdd-quality-loop/rules/`）として追加する。全ての解析器に、文法から生成した入力を与える差分試験を置く。
- **REQ-020（分類 E: 主張台帳）**: v2.3.1 以降の CHANGELOG の主張（Added・Changed・Fixed・Security・Breaking の各項目）と、ADR の決定には、台帳 `contracts/claims.json` の ID を付ける。台帳の各主張には、CI で実行される検査（`verified_by`）と、その検査が失敗できることを示す負例（`negative`）を登録する。
- **REQ-021（分類 F: 実行鮮度）**: カタログの全スイートについて、最後に実行された日時と結果を記録する。退役していないスイートで、14 日以上どこでも実行されていないものがあれば、リリースを止める。
- **REQ-022（分類 E・F・G: 監査の再生とリリースの関門）**: 本監査で再現した指摘は、指摘の ID を名前に含む回帰試験（監査再生スイート）にする。`publish-release.yml` は、次の4つを全て満たした場合だけリリースする。
  1. 主張台帳の検査が合格している。
  2. 実行鮮度の検査が合格している。
  3. 監査再生スイートが合格している。
  4. 独立レビューの記録がある。

### 再発防止の受入基準

- **AC-024 (REQ-016)**: `GuardMediation` の正の構成は、TLC で違反なしに完了する。3 つの負の構成（実体のパスを使わない、`Move to` を評価しない、未知のツールを評価しない）は、それぞれ不変条件 `NoAgentSelfApproval` の違反で終わる。`formal-models` ジョブが、この4構成を検査する。
- **AC-025 (REQ-017)**: 全探索試験は、T-009 を適用する前のガードに対して、M7 の 3 経路それぞれの反例を報告して失敗する。T-009 を適用した後のガードでは合格する。`mapping.json` の `GuardMediation.actions` のキーと、試験の語彙が一致しない場合、試験は失敗する。
- **AC-026 (REQ-018)**: 権限フラグを持たないフック定義を一時的に追加すると、試験は失敗する（Antigravity と同じ漏れを検出できることの確認）。いずれかのフック定義に `--env-file-if-exists=.sdd/env` を戻すと、静的検査は失敗する。
- **AC-027 (REQ-019)**: `isApprovedValue` の外に `/Approved/` を判定する正規表現を書くと、Agent Lint が失敗する。差分試験は、M8 を修正する前の `task-validation.ts` に対して不一致を報告して失敗する。
- **AC-028 (REQ-020)**: 台帳の ID を持たない項目を CHANGELOG の v2.3.1 以降の節に追加すると、検査は失敗する。`verified_by` のスイートがどの CI ジョブからも実行されない場合も、`negative` が失敗しない（検査が空振りしている）場合も、検査は失敗する。M1（`triggers` が 0 件）を負例として登録すると、TIA の主張の検査は失敗する。
- **AC-029 (REQ-021)**: 最終実行が 14 日より前のスイートがある状態で、`publish-release.yml` を手動で起動すると、リリースの前に停止する。
- **AC-030 (REQ-022)**: 監査再生スイートは、指摘 H1〜H3a・M1〜M9 のうち、試験で再現できるもの全てを含む。各試験の名前は指摘の ID を含む。`publish-release.yml` は、REQ-022 の4条件のどれか1つでも欠けると停止する。

### TLA+ と TLC の活用の要件

2026-11-29 の調査では、7 モデルが使っていたのは、cfg の `SPECIFICATION`・`CONSTANT`・`INVARIANT`・`CHECK_DEADLOCK` だけだった。公平性・時相の性質・`TLCGet`・カバレッジ・機械可読な反例は使っていない。これらを使って、検査の確かさを上げる（design.md 16 章）。

- **REQ-023（合否を機械可読に判定する）**: 形式ゲートは、TLC の終了コードと `-tool` のメッセージで合否を判定する。英文の正規表現では判定しない。反例は `-dumpTrace json` で証跡に残し、TLC の版の文字列を記録する。
- **REQ-024（空振りを検出する）**: 正の構成では、遷移数が 0 のアクションと、状態数が下限（`mapping.json` の `min_distinct_states`）を下回ることを、どちらも失敗として扱う。
- **REQ-025（状態グラフから適合試験を作る）**: 正の構成の全状態グラフ（`-dump dot,actionlabels`）から、全ての遷移を通る系列を作り、モデルごとのドライバで実装に適用する。また、`formal-trace.mjs` のトレース検証を、7 モデル全てに広げる。
- **REQ-026（時相の性質を検査する）**: TaskLock と GateLifecycle に、公平性と `PROPERTY` を追加する。それぞれの負の構成で、活性の違反を検出できることを確かめる。
- **REQ-027（規模を上げた検査）**: 各モデルの集合を `CONSTANT` に出す。週次ジョブで、規模を上げた構成の全状態の検査と、シードを記録したランダムな深い探索を行う。

### TLA+ と TLC の活用の受入基準

- **AC-031 (REQ-023)**: `run-formal-gate.mjs` に、違反の文言を変えた（終了コードは 12 のままの）TLC の出力を与えても、違反として判定される。表にない終了コード（例: 99。A-4）を与えると、ゲートが失敗する。証跡に `TLC2 Version` と、`-dumpTrace json` の反例ファイルが含まれる。
- **AC-032 (REQ-024)**: 正の構成から1つのアクションを到達不能にする（ガードを `FALSE` にする）と、カバレッジの検査が失敗する。`Init` を絞って状態数を下限未満にすると、`-postCondition` の検査が失敗する。現在の 7 モデルは、どちらの検査にも合格する。
- **AC-033 (REQ-025)**: 7 モデルそれぞれで、状態グラフの全ての遷移が、生成された系列のどれかに含まれる（遷移の網羅率 100%）。ドライバのアクション名と `mapping.json` の `actions` が一致しない場合、試験は失敗する。7 モデル全てに `trace.fields` と `actor_actions` がある。
- **AC-034 (REQ-026)**: TaskLock と GateLifecycle の正の構成は、`PROPERTY` を含めて違反なしに完了する。公平性または上限を外した負の構成は、活性の違反（終了コードは EC.java の表の値）で終わる。
- **AC-035 (REQ-027)**: 週次ジョブの証跡に、規模を上げた構成の状態数と、ランダムな探索のシード・系列数・平均の長さが記録されている。違反が出た場合、記録したシードで再実行すると同じ違反が再現する。

### 技術では保証できない部分

- **ホストの挙動**: Claude Code・Codex・Copilot・Gemini・Antigravity が、フックの引数や `env` をどう扱うかは、ホストの実装に依存する。REQ-018 の試験は、定義した起動コマンドの挙動だけを保証する。ホスト側の変化は、T-001 の実行時の自己証明（`process.permission` がなければ警告）で検出する。
- **独立性（分類 G）**: 保守者が1人である限り、二者レビューは技術では強制できない。REQ-022 の独立レビューの記録で代替する。記録は、実装者と別の AI レビュアー（敵対的レビュー）の判定（`VERDICT:` 行）と、レビュー対象のコミット SHA の組とする。この記録が保証するのは、「独立した視点で確認したこと」までである。人間の承認の代わりにはならない。
- **モデルの妥当性**: TLA+ が保証するのはモデルの性質である。REQ-017 の全探索試験は、長さ 3 以下の系列と、小さなパスの集合の範囲でだけ、実装との一致を保証する。REQ-025 の適合試験は、モデルの全遷移を通るが、モデルにない実装の振る舞い（モデルの抽象化で落とした細部）までは保証しない。

## 監査指摘との対応

| 指摘 | 内容 | 要件 | 受入基準 | タスク |
|---|---|---|---|---|
| H1 | NODE_OPTIONS で権限が無効になる（Antigravity は権限フラグなし） | REQ-001 | AC-001, AC-002, AC-003 | T-001 |
| H2 | Node < 26.13 でガードが黙って無効になる | REQ-004, REQ-011 | AC-007, AC-008, AC-017 | T-002, T-008 |
| H3 | `.sdd/env` 経由のコード注入 | REQ-002 | AC-004 | T-001 |
| H3a | `.sdd/env` による仕様ガードの解除 | REQ-002 | AC-005 | T-001 |
| M1 | TIA が機能していない | REQ-007 | AC-011, AC-012 | T-004, T-006 |
| M2 | リネームで改廃ガードを回避できる | REQ-005 | AC-009 | T-003 |
| M3 | `ci_jobs` が実態と違う | REQ-007 | AC-011 | T-004 |
| M4 | 壊れたゴーストテストが残っている | REQ-006, REQ-008 | AC-010, AC-013, AC-014 | T-003, T-005 |
| M5 | TLA+ が CI で検査されていない | REQ-009 | AC-015 | T-006 |
| M6 | USERGUIDE の Node 要件が正反対 | REQ-010 | AC-016 | T-007 |
| M7 | ソフトガードのすり抜け経路が3つある | REQ-012 | AC-018, AC-019, AC-020 | T-009 |
| M8 | MCP の承認文法が #830 と違う | REQ-013 | AC-021 | T-010 |
| M9 | CODEOWNERS の強制が有効でない | REQ-014 | AC-022 | T-011 |
| L1 | 書込許可が仕様より広い | REQ-003 | AC-006 | T-001 |
| L2 | Claude フックの `env` が非公式のフィールド | REQ-011 | AC-017 | T-008 |
| L3 | テスト退役が CHANGELOG にない | REQ-011 | AC-017 | T-008 |
| L4 | `GateAuditBinding` の独立性がない | 対象外 | — | — |
| L5 | #812 のエラー文言が古い | REQ-011 | AC-017 | T-008 |
| L6 | インストーラ内コメントが古い | REQ-010 | AC-016 | T-007 |
| L7 | `local-env-mcp` の削除予定が未実施 | REQ-015 | AC-023 | T-011 |
| L8 | トークン削減率を検証できない | 対象外 | — | — |

再発防止のタスクは T-012〜T-018 である。各タスクの `Audit:` 行に、防ぐ分類（A〜G）と指摘の ID を記載している。

## 要件一覧

- **REQ-001（権限サンドボックスを NODE_OPTIONS から独立させる）**: 全ホストのフックは、Node の権限を CLI フラグで直接渡す。`--config-file` は使わない。`hook.node.json` と `readonly.node.json` は削除する。
- **REQ-002（フックはリポジトリ由来の環境ファイルを読まない）**: フックと `sdd-doctor` の起動コマンドから `--env-file-if-exists=.sdd/env` を除く。`SDD_ALLOW_SPEC_EDIT` は、ホストのプロセス環境から渡された場合だけ有効にする。
- **REQ-003（書込範囲を仕様どおりにする）**: フックの書込許可は、`.sdd/drift-events.jsonl` の追記だけにする。`.sdd/env` を含む `.sdd/` 配下のその他のファイルと、`.sdd` ディレクトリの作成は拒否する（改訂 A-1）。
- **REQ-004（ランタイム下限を明示的に失敗させる）**: Node が `minNodeVersion` 未満のとき、ガードは `AGENT_STOP` を判定した後に、利用者に見えるエラーで終了する。インストーラ・`sdd-doctor`・CHANGELOG も同じ下限を明示する。
- **REQ-005（テスト改廃ガードがリネームを検査する）**: `tests/` のテストを `tests/` の外へ移すリネームは、削除と同じく `sdd/approved-test-retirements.json` の承認を必要とする。
- **REQ-006（ゴーストテストの判定を明示的にする）**: 「テスト本文に `retired` か `existsSync` を含むか」による除外をやめる。不在を意図して検査する参照は、許可リストに登録した場合だけ除外する。許可リストの保護の範囲は REQ-014 に従う。
- **REQ-007（カタログと TIA を実態に合わせる）**: CI で実行するスイートには `triggers` を必須にする。`ci_jobs` フィールドは削除する。実行状態は `verification-catalog-status.mjs` が workflow から算出する。
- **REQ-008（壊れたテストの解消と常時シグナル）**: 監査で特定した 3 スイートを修復するか、正式に退役させる。全カタログスイートを定期実行するジョブを追加する。
- **REQ-009（形式モデルを CI で検査する）**: 7 モデル 19 構成（A-4）を、固定版の TLC で検査する CI 必須ジョブを追加する。
- **REQ-010（文書の Node 下限を SSOT から生成する）**: `USERGUIDE.md`・`docs/architecture/mcp-v2-spec.md`・インストーラ内コメントの Node 下限を `contracts/release-manifest.json` から生成し、`sync-ssot --check` の対象に加える。
- **REQ-011（リリース記載を実態に合わせる）**: CHANGELOG の v2.3.1 の節に、v2.3.0 の Breaking（遡及の記載）とテスト退役を記載する。ADR-0055 に改訂を追記する。#812 のエラー文言を現状に合わせる。
- **REQ-012（ソフトガードのすり抜け経路を塞ぐ）**: ガードは、保護対象かどうかを実体のパスで判定する。`apply_patch` の `Move to` を、移動先への書込として評価する。ファイルパスの引数を持つ未知のツールを、書込として評価する。
- **REQ-013（承認文法を一本化する）**: MCP の `parsers/task-validation.ts` を含む全系統が、`v2-readonly-core` の `isApprovedValue` で承認を判定する。
- **REQ-014（レビュー強制の主張を実設定に合わせる）**: ADR-0051・ADR-0056・本仕様が述べる CODEOWNERS の保証を、`.github/rulesets/main.json` の実設定と一致させる（Q4 で方式を決める）。
- **REQ-015（予告した削除を実施するか、延期を告知する）**: v2.1.0 が v2.2.0 で削除すると予告した `local-env-mcp` について、削除するか、延期を CHANGELOG に記載する。

## 受入基準（Acceptance Criteria）

- **AC-001 (REQ-001)**: `NODE_OPTIONS=--max-old-space-size=4096` を設定した状態で、全ホストのフックコマンドが起動するプロセスについて、`process.permission` が有効で、許可外の書込と `child_process` の起動が `ERR_ACCESS_DENIED` になる。この試験を CI の `v2-guardrails` ジョブで実行する。
- **AC-002 (REQ-001)**: `plugins/sdd-quality-loop/config/hook.node.json` と `readonly.node.json` が存在しない。`--config-file` という文字列が、フックマニフェスト・workflow・インストーラのどこにも残っていない。
- **AC-003 (REQ-001)**: 7 か所のフック起動定義（Claude、Codex POSIX、Codex Windows、Copilot bash、Copilot PowerShell、Gemini、Antigravity）が、同じ権限フラグ列を同じ順で持つ。パリティ試験がこれを検査する。
- **AC-004 (REQ-002)**: `.sdd/env` に `NODE_OPTIONS=--import=./evil.mjs` を置いても、フック実行時に `evil.mjs` が実行されない。
- **AC-005 (REQ-002)**: `strict` モードで、`.sdd/env` に `SDD_ALLOW_SPEC_EDIT=1` を置いても、承認済み仕様の本文編集は exit 2 で止まる。プロセス環境に `SDD_ALLOW_SPEC_EDIT=1` がある場合は、従来どおり許可して `allow_override` を記録する。
- **AC-006 (REQ-003)**: `.sdd` が既にある場合、フックプロセスから `.sdd/drift-events.jsonl` への追記は成功し、`.sdd/env`・`.sdd/guardrails.yaml`・プロジェクト直下への書込は `ERR_ACCESS_DENIED` になる。`.sdd` がない場合、その作成は `ERR_ACCESS_DENIED` になり、`.sdd` は作られない（改訂 A-1）。
- **AC-007 (REQ-004)**: Node が `minNodeVersion` 未満で `AGENT_STOP` があるとき、ガードは exit 2 で止める。`AGENT_STOP` がないとき、ガードは exit 1 で終了し、標準エラーに現在の版・必要な版・「ガードは動作していない」ことを日英で出す。
- **AC-008 (REQ-004)**: `install.sh` と `install.ps1` の Node 下限未満の警告文が、「ソフトガードは仕様と承認を保護しない」ことと、「AGENT_STOP は Node 22.13 以上でのみ有効で、それより古い Node ではフック自体が起動しない」ことを明記する。`sdd-doctor` は下限未満を `ng` として報告する（改訂 A-2）。
- **AC-009 (REQ-005)**: `check-ecosystem-impact` は、`R tests/x.tests.py → attic/x.py` に承認がなければ違反を報告し、exit 1 で終わる。`tests/` 内でのリネームは、新しいパスがカタログにあれば違反にしない。
- **AC-010 (REQ-006)**: ゴースト判定は `tests/ghost-reference-allowlist.json` に登録した組だけを除外する。テスト本文の単語では除外しない。既存の正当な不在検査は、許可リストに全て登録されている。
- **AC-011 (REQ-007)**: `test.yml` が実行する全スイートが、カタログで1件以上の `triggers` を持つ。持たない場合、`verification-catalog-status --check` が失敗する。カタログに `ci_jobs` フィールドが残っていない。
- **AC-012 (REQ-007)**: `plugins/sdd-quality-loop/scripts/v2/run-sdd-gate.mjs` を変更した差分に対して、`check-ecosystem-impact` が1件以上の影響スイートを報告する。
- **AC-013 (REQ-008)**: 監査で特定した 3 スイートが、修復されて合格するか、`sdd/approved-test-retirements.json` の承認つきで退役している。
- **AC-014 (REQ-008)**: 週1回の定期ジョブが、カタログの全スイートを runtime ごとに実行し、失敗したスイートの一覧を成果物に残す。このジョブは `required-checks` に含めない。
- **AC-015 (REQ-009)**: `formal-models` ジョブが、SHA-256 を検証した固定版の `tla2tools.jar`（design.md 7.1 の日付つきナイトリー版の複製）で 19 構成（A-4）を検査する。正の構成は exit 0、負の構成は exit 12 で、かつ違反した不変条件が期待と一致した場合に合格とする。このジョブは `required-checks` に含める。
- **AC-016 (REQ-010)**: `USERGUIDE.md`・`docs/architecture/mcp-v2-spec.md`・`install.sh`・`install.ps1` の Node 下限が、`release-manifest.json` の `minNodeVersion` と一致する。手で書き換えると `sync-ssot --check` が失敗する。
- **AC-017 (REQ-011)**: CHANGELOG の v2.3.1 の節に、v2.3.0 の Breaking（Node 下限の引き上げ）、本修正の Breaking（フック起動方式の変更、`.sdd/env` を読まない）、v2.3.0 で退役した 8 本のテストが記載されている。ADR-0055 に、REQ-007 の改訂（`--config-file` から CLI フラグへの変更）が追記されている。`run-sdd-gate.mjs` の #812 エラー文言が、残る制約だけを述べている。

- **AC-018 (REQ-012)**: シンボリックリンク経由で `tasks.md` と `domain/context-map.md` に承認を追加する Edit と Write は、exit 2 で止まる。
- **AC-019 (REQ-012)**: `apply_patch` の `*** Update File: <別名>` と `*** Move to: <保護対象>` で承認を持ち込む変更は、exit 2 で止まる。承認を増やさない移動は、従来どおり許可する。
- **AC-020 (REQ-012)**: `file_path`・`path`・`notebook_path` のいずれかを持つ未知のツール（例: `mcp__filesystem__write_file`）が承認を追加する場合、exit 2 で止まる。これらの引数を持たない未知のツールは、従来どおり許可する。
- **AC-021 (REQ-013)**: `Approved`、`Approved (owner)`、`Approved (2026-11-01 owner)`、`Approved (alice 2026-11-01T00:00:00Z)`、`approved`、`Approved now` の 6 入力について、ゲート（`parseTaskBlock`）・計画（`parseTasksSummary`）・MCP（`parseTaskState`）・ソフトガードの判定が一致する。パリティ試験がこれを検査する。
- **AC-022 (REQ-014)**: ADR-0051・ADR-0056・README・THREAT-MODEL・本仕様の CODEOWNERS に関する記述が、`.github/rulesets/main.json` の `require_code_owner_review` の値と矛盾しない。
- **AC-023 (REQ-015)**: `mcp/local-env-mcp/` が削除されている。または、CHANGELOG の v2.3.1 の節に、延期とその理由・新しい予定版が記載されている。

## 対象外

- `Bash` ツール経由の仕様編集は検出しない。「Local Soft, Boundary Firm」（ADR-0051）の既知の制約で、境界は CI と CODEOWNERS が担う。
- `effectiveRoot` がフックの作業ディレクトリと異なる入れ子プロジェクトでは、drift イベントを記録しない（従来も同じ）。ガードの判定には影響しない。
- `GateAuditBinding` の運用（ハッシュ固定値の更新者の独立性）は、プロセスの問題として本仕様では扱わない。
- MCP サーバー（`sdd-forge-mcp`）への権限フラグ適用は扱わない（ADR-0055 でも任意としている）。

## 要確認事項（承認時に決める）

- **Q1 ランタイム下限**: 推奨は「フックも `26.13.0` のまま、下限未満では明示的に失敗させる」（REQ-004）。代案として、CLI 権限フラグは Node 22.13 以上で動くので、フックだけ下限を 22.13 にする案もある。代案は Node 22・24 を CI 行列に追加しない限り検証されないため、推奨しない。
- **Q2 リリース版**（決定済み）: `v2.3.0` のタグは 2026-11-29 に 76949c2df へ付与された。本修正は `v2.3.1` で出す。H1〜H3 と M7 は、`v2.3.1` の CHANGELOG の `### Security` に記載する。
- **Q3 壊れた 3 スイートの扱い**: 推奨は、削除済みコンポーネントを対象にしたケースだけ削り、残りを修復すること。全ケースが削除済みコンポーネント向けのスイートは退役させる。
- **Q6 TLC の版の固定方法**: 推奨は、日付つきのナイトリー版（`2026.11.28`）を、このリポジトリの GitHub Release に複製して固定すること（design.md 7.1）。リリースの作成はリポジトリ設定の操作なので、オーナーが行う。代案として安定版 `v1.7.4` に固定する案もある。ただしその場合、REQ-023 の `-dumpTrace` と REQ-024 の `-postCondition` が使えず、両要件を見直す必要がある。
- **Q5 再発防止の閾値と担い手**: 推奨は、実行鮮度の閾値を 14 日とすること（週次のフル回帰が2回続けて失敗するか、止まった時点で検出する）。独立レビューは、本監査と同じく、実装者と別のセッションで動く AI レビュアーが敵対的レビューとして行う。閾値を短くすると週次ジョブの一時的な障害でリリースが止まるので、7 日未満は推奨しない。
- **Q4 CODEOWNERS の扱い（M9）**: 推奨は (b)。ADR-0051・ADR-0056・本仕様の「CODEOWNERS 保護」を、「PR の差分として見え、承認 1 件が必要（管理者はバイパス可）」という実際の保証に書き直す。(a) `require_code_owner_review: true` にする案は、保守者が1人の現状ではマージできなくなるので、推奨しない。
