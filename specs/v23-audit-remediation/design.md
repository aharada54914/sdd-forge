# 設計書（SDD Core）: v23-audit-remediation

- **Requirements**: `specs/v23-audit-remediation/requirements.md`
- **Target Base**: `main` `7af983bab`（`v2.3.0` のタグは 76949c2df）
- **Target Release**: `v2.3.1`
- **検証環境**: Node 22.23.5 / 26.13.0、PowerShell 7.5.4、TLC 1.7.4（2026-11-29 に設計の前提を実機で確認済み）

## 1. 方針

- 監査で再現した不一致だけを閉じる。新しい仕組みは足さず、既存の仕組み（`sync-ssot` の生成ブロック、`approved-test-retirements.json`、`verification-catalog-status.mjs`）を使う。
- 削除を先に行う。`*.node.json` と `--env-file-if-exists` を外してから、パリティ試験を足す。
- 各タスクは、失敗する試験を先に置き、修正後に合格させる。
- 例外: 再発防止（15 章）は、新しい仕組みを足す。主張台帳・実行鮮度・リリースの関門・`GuardMediation` の4つである。足す理由は、どれも既存の仕組みでは表せない保証（主張に検査があること、検査が失敗できること、試験が実行されていること）だからである。それ以外は既存の部品（`formal-models` ジョブ、ast-grep 規則、`verification-catalog-status.mjs`、#835 の判定規則）を使う。

## 2. 権限サンドボックス（REQ-001〜003 / H1・H3・H3a・L1）

### 2.1 比較した形

| 案 | 内容 | 判定 |
|---|---|---|
| A | `--config-file` をやめ、権限を CLI フラグで直接渡す | **採用** |
| B | `--config-file` を残し、ガード起動時に `process.permission` を確認して fail-closed にする | 不採用。`NODE_OPTIONS` を設定した利用者全員のガードが止まる |
| C | 引数なしのランチャーが版を判定し、フラグ付きで自分を再起動する | 不採用。ツール呼び出しごとに Node の起動が2回になる |

A を選ぶ理由は次の3つ。

- CLI フラグは `NODE_OPTIONS` があっても有効になる（Node 22.23 と 26.13 で確認）。
- 状態の持ち主が1つ（フック定義）になる。
- 設定ファイル2本が消える。

### 2.2 フラグ列（全ホスト共通、この順序）

```
--permission
--allow-fs-read=*
--allow-fs-write=.sdd/drift-events.jsonl
--disable-proto=throw
--disallow-code-generation-from-strings
```

- 書込の許可は `.sdd/drift-events.jsonl` だけにする（改訂 A-1、2026-11-29）。
  - 当初は `.sdd` ディレクトリも許可する案だった。しかし、起動時に `.sdd` が既に存在すると、Node はディレクトリへの許可として扱い、`.sdd/env` と `.sdd/guardrails.yaml` を含む配下の全ファイルへの書込を許す（Node 26.13 で確認）。`.sdd` が存在しない場合だけ、そのパスへの許可として扱う。攻撃が成立する状況では `.sdd` が既に存在するので、この案は採らない。
  - 代わりに、`appendDriftEvent` は `.sdd` が存在しない場合にだけ作成を試みる。サンドボックスの下ではこの作成が拒否されるので、drift の記録は行われない（助言のための記録なので、判定には影響しない）。
- 相対パスは、フックプロセスの作業ディレクトリを基準に解決される。どのホストもフックをプロジェクトのディレクトリで起動するので、これで足りる。入れ子プロジェクトは対象外（要件「対象外」を参照）。
- `--env-file-if-exists=.sdd/env` は削除する（REQ-002）。

### 2.3 ホスト別の書き方

| 定義 | 形式 | `*` の扱い |
|---|---|---|
| `plugins/sdd-quality-loop/hooks/claude-hooks.json` | exec 形式（`args` 配列） | シェルを通らないので、そのまま書く |
| `codex-hooks.json` `command` | bash 文字列 | `'--allow-fs-read=*'` と単一引用符で囲む。囲まないと bash がグロブとして展開する |
| `codex-hooks.json` `command_windows` | `spawnSync` の配列 | そのまま書く |
| `copilot-hooks.json` `bash` | bash 文字列 | 単一引用符で囲む |
| `copilot-hooks.json` `powershell` | PowerShell | `'--allow-fs-read=*'` と単一引用符で囲む。Unix の pwsh はネイティブコマンドの引数を展開する |
| `plugins/sdd-quality-loop/gemini/hooks/hooks.json` | bash 文字列 | 単一引用符で囲む |
| `plugins/sdd-quality-loop/hooks.json`（Antigravity） | シェル文字列（現行は権限フラグなし） | 単一引用符で囲む。現行の `node ./scripts/v2/sdd-soft-guard.mjs --emit antigravity` に、2.2 の列を足す |

`.github/workflows/sdd-guardrails.yml` の `sdd-doctor` は、読取専用の列（`--allow-fs-write` の2行を除く列）を使う。

### 2.4 削除するもの

- `plugins/sdd-quality-loop/config/hook.node.json`
- `plugins/sdd-quality-loop/config/readonly.node.json`（`config/` が空になれば、ディレクトリも削除する）
- 全フック定義と `sdd-guardrails.yml` の `--config-file=...` と `--env-file-if-exists=.sdd/env`
- `install-payload.txt`・`release-manifest.json`・`plugin.manifest.json` に参照があれば、その参照

### 2.5 `SDD_ALLOW_SPEC_EDIT`

ガードのコードは変えない。`evaluateHookPayload` は `process.env` を読む。`.sdd/env` が読み込まれなくなるので、値はホストのプロセス環境からしか入らない。AC-005 の試験で、`.sdd/env` に書いた値が効かないことと、プロセス環境の値は効くことの両方を固定する。

### 2.6 起動時の自己確認

`sdd-soft-guard.mjs` の `main()` の先頭で、`process.permission` がない場合に1行の警告を標準エラーに出す。判定は変えない。ホストがフラグを落とすような回帰を、利用者が気づけるようにするための信号で、ガードは止めない。

### 2.7 試験

`tests/node26-ts7-optimization.test.mjs` の AC-016 を書き換える。

1. 子プロセスに `NODE_OPTIONS=--max-old-space-size=4096` を明示的に渡す。CI の環境に依存させない。
2. 7 つのフック定義（Antigravity を含む）からフラグ列を抽出し、2.2 の列と完全一致することを検査する（AC-003）。
3. 抽出したフラグ列で、AC-001・AC-004・AC-006 の挙動を検査する。
4. `tests/v2-soft-guard.test.mjs` に AC-005 のケースを追加する。

## 3. ランタイム下限（REQ-004 / H2）

### 3.1 ガード

`sdd-soft-guard.mjs` の `main()` で、入力を解析した直後に次の順で判定する。

1. `AGENT_STOP` がプロジェクト直下か `cwd` にあれば、既存の処理で exit 2。この判定は `fs.existsSync` だけで行い、版に依存しない。
2. `process.versions.node` が `MIN_NODE_VERSION` 未満なら、日英のメッセージを標準エラーに出して exit 1。
3. それ以外は従来どおり。

`MIN_NODE_VERSION` は、`sync-ssot.mjs` の生成ブロックで `release-manifest.json` の `minNodeVersion` から生成する。マーカーは `// BEGIN GENERATED:guard-min-node` とする。既存のマーカー関数は `#` 形式と `<!-- -->` 形式しか扱わないので、`.mjs` と `.ts` のときに `//` 形式を選ぶ分岐を1つ足す。ガードはゼロ依存のままとし、実行時にマニフェストを読まない。マニフェストはプラグインのキャッシュに同梱されないためである。

exit 1 を選ぶ理由: Claude Code は exit 2 以外の失敗を非ブロッキングのエラーとして利用者に表示する。exit 2 にすると全てのツール呼び出しが止まり、作業できなくなる。exit 0 だと利用者に何も表示されない。

Node 22.13 未満では `--permission` 自体が `bad option` で失敗する。Node の標準エラーがそのまま表示されるので、追加の対処はしない。Node 20 は 2026-04-30 に EOL になっている。

### 3.2 インストーラと doctor

- `install.sh`（`node_version_ok` の警告）と `install.ps1`（`$script:MinNodeVersion` の警告）の文言に、「ソフトガードと AGENT_STOP は動作しない」と追記する。導入は止めない（現行どおり）。
- `sdd-doctor.mjs` の `collectRuntimeDiagnostics` で、`minNodeVersion` 未満を `INFO` から `NG` に変える。「推奨版」と「必須版」が同じ値になるので、`RECOMMENDED_NODE_VERSION` を `MIN_NODE_VERSION` という名前に変える。

## 4. テスト改廃ガード（REQ-005・006 / M2・M4）

### 4.1 リネーム

`scripts/check-ecosystem-impact.mjs` の差分ループで、`R` を次のように扱う。

- `isTestFile(oldPath) && !isTestFile(path)` のとき、`oldPath` を `D` と同じ規則で検査する。検査には、退役エントリ、`git_blob_sha`、`negative_parity_verified` を使う。
- `isTestFile(oldPath) && isTestFile(path)` のとき、`path` がカタログにあれば違反にしない。ない場合は、既存の `verification-catalog-status --check` が検出する。

`resolveGitChanges` に `-M` を明示する（`diff.renames` の利用者設定に依存させない）。

### 4.2 ゴースト判定の許可リスト

`findGhostTestsReferencingDeleted` から、本文の単語（`retired`・`existsSync`）による除外を削除する。代わりに `tests/ghost-reference-allowlist.json` を読み込む。

```json
{ "schema": "sdd-ghost-allowlist/v1",
  "entries": [ { "test": "tests/node26-ts7-optimization.test.mjs", "path": "mcp/shared/sync-diagnostics.py", "reason": "asserts retirement (REQ-008 of node26-ts7-mcpv2-optimization)" } ] }
```

- 照合は `test` と `path` の組で行う。
- 初期エントリは、現行の試験で不在を検査している参照から作る。抽出には `assert.equal(fs.existsSync(...), false)` などを grep で使う。
- 許可リストは `CODEOWNERS` の対象に加える。目的はレビュー依頼の自動化である（`require_code_owner_review` は `false` のため、コードオーナーの承認は強制されない。13 章・Q4 (b)）。

## 5. カタログと TIA（REQ-007 / M1・M3）

- `tests/verification-catalog.json` から `ci_jobs` を削除する。実行状態は、既存の `verification-catalog-status.mjs` が workflow から算出する（#862 の方針を完結させる）。
- `ci_jobs` を読んでいるのは次の 5 ファイル（2026-11-29 に `git grep ci_jobs` で確認）。同じコミットで直すか、v1 専用でどこからも呼ばれないものは 4 章の手順で退役させる。
  - `tests/verification.py`
  - `tests/verification-impact.py`
  - `tests/verification-workflow.py`
  - `tests/required-checks-posix.tests.py`
  - `tests/verification-catalog-status.mjs`
- `docs/contributor/coding-standards/audit/` 配下は監査証跡なので変更しない。
- `test.yml` が実行する 27 スイートに `triggers` を付ける。初期値は、各スイートが起動するスクリプトのパスのグロブとする（例: `tests/v2-formal-gate.test.mjs` → `plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs`、`plugins/sdd-quality-loop/scripts/v2/formal-*.mjs`、`specs/self-verification/formal/**`）。
- `verification-catalog-status.mjs --check` に、「`state === 'run'` のスイートで `triggers` が空なら失敗」を追加する。
- `check-ecosystem-impact` は、TIA を報告するだけにとどめる。結果を使ってテストを選別すること（どのテストを実行するかを TIA で決めること）は、本仕様では行わない。ADR-0056 の記述をこれに合わせる。

## 6. 壊れたスイートと定期実行（REQ-008 / M4）

| スイート | 参照している削除済みファイル | 方針（Q3 の推奨） |
|---|---|---|
| `tests/session-models.tests.py` | `plugins/sdd-implementation/scripts/session-panelist.py` | panelist のケースを削除し、`session-models.py` のケースを残す |
| `tests/gemini-environment-loops.tests.py` | `check-hook-activation-handshake.py` ほか | 削除済みのハンドシェイク向けのケースを削除する。インストーラのケース 2 件は失敗の内容を調べ、修復する |
| `tests/sdd-domain-multitarget-T-003.tests.py` | `plugins/sdd-quality-loop/skills/quality-gate/SKILL.md` | `SelectedPlanTests` の 2 ケースを v2 の `sdd-gate` へ向け直すか、削除する |

各スイートの合格ケースの数を、変更の前と後で記録し、PR に記載する。

定期ジョブ `.github/workflows/full-regression.yml` を追加する。

- 実行時刻は毎週月曜 03:17 JST（`cron: '17 18 * * 0'`）とし、手動実行もできるようにする。
- カタログの全スイートを runtime ごとに実行する。`continue-on-error` を使い、失敗したスイートの一覧を `$GITHUB_STEP_SUMMARY` と成果物に残す。
- `required-checks` には含めない。目的は、ゴーストテストを早く見つけるための常時シグナルである。

## 7. 形式モデルの CI 検査（REQ-009 / M5）

`test.yml` に `formal-models` ジョブを追加し、`required-checks` の `needs` に加える。

### 7.1 TLC の版

| 候補 | 長所 | 短所 | 判定 |
|---|---|---|---|
| `v1.7.4`（安定版） | 公式のリリースのファイルが固定されている | `-dumpTrace`・`-postCondition`・`-loadTrace`・`-noGenerateSpecTE` がない。16 章の活用ができない | 不採用 |
| `v1.8.0` のアセットをそのまま取得 | 最新の機能がある | 毎日差し替わる（2026-11-29 時点で `2026.11.28`）。SHA-256 で固定できない | 不採用 |
| **日付つきのナイトリー版を自前のリリースに複製する** | 最新の機能があり、SHA-256 で固定できる | 更新は手作業（下記の手順） | **採用** |

- 固定する版: `TLC2 Version 2026.11.28.004411 (rev: 40a7882)`、SHA-256 `df7cef5d37bcca879817424c001696e07fd094d68a72690449af3045fd972469`（2026-11-29 に取得して確認した）。
- 複製先: このリポジトリの GitHub Release `tlc-2026.11.28`（アセット名 `tla2tools.jar`）。CI はここから取得し、SHA-256 が一致しなければ失敗する。
- 更新の手順: 新しいナイトリー版を取得し、18 構成と 16 章の検査が全て期待どおりになることを確認する。その後、新しい日付のリリースに複製し、`release-manifest.json` の `tlcVersion` と `tlcSha256` を更新する。版の値は `sync-ssot` で workflow に生成する。
- 参考: 同じ 18 構成は、`v1.7.4`（SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`）でも期待どおりの結果になった。

### 7.2 実行と合否

- Java: `actions/setup-java`（コミット SHA で固定、`distribution: temurin`、`java-version: 21`）。
- 実行: `node plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs --adapter tlc --mode strict` を、`mapping.json` の各モデルについて実行する。
  - 正の構成は `--cfg` で、負の構成は `--negative-cfg` と `--expected-invariant` で渡す。
  - `--base-ref` は渡さない。渡すと、入力が変わっていない場合に `SKIPPED` で終わる。
- 合否は、TLC の終了コードと `-tool` のメッセージで判定する（16.1）。正の構成は exit 0、負の構成は exit 12 で、かつ違反した不変条件の名前が期待と一致することとする。2026-11-29 にナイトリー版で、正の構成の exit 0 と負の構成の exit 12 を確認した。
- 所要時間の目安は 1 分未満（状態数は最大 104）。16 章の検査を加えても、2 分未満を目安とする。

## 8. 文書の Node 下限（REQ-010 / M6・L6）

`sync-ssot.mjs` の生成対象に、次の箇所を追加する。いずれも既存の `BEGIN GENERATED` 方式を使う。

- `USERGUIDE.md` L49・L76・L308 の Node 要件の文。誤った「撤廃済み」の記述は削除する。
- `docs/architecture/mcp-v2-spec.md` の `Runtime Requirement` 行。
- `install.sh` L812 と `install.ps1` L699 のコメント。
- ADR（`docs/adr/*.md`）は変更しない。ADR は決定時点の記録なので、新しい決定は追記で表す。

## 9. リリース記載（REQ-011 / H2・L2・L3・L5）

- `v2.3.0` はタグ付け済みなので、その節は書き換えない。CHANGELOG の v2.3.1 の節に `### Breaking` を追加し、次の3点を記載する。
  - v2.3.0 でフックと MCP の Node 下限を 20 から 26.13.0 に上げていたこと（遡及の記載）。
  - 下限未満では、ガードが exit 1 で終わること。
  - フックが `.sdd/env` を読まなくなったこと。
- 同じ節の `### Removed` に、v2.3.0 で退役した 8 本のテストと、退役の記録先（`sdd/approved-test-retirements.json`）を記載する。
- 同じ節に `### Security` を追加し、H1・H3・H3a・M7 を、影響を受ける版（H1〜H3a は v2.3.0、M7 は v2.0.0 以降）と修正内容とともに記載する。
- ADR-0055 に「改訂（2026-11）」節を追加する。`--config-file` は `NODE_OPTIONS` があると無視されるので、CLI フラグに変えたことを記録する。
- `run-sdd-gate.mjs` の #812 メッセージから「cannot run the Concept Test yet」を削除する。残る制約（`sdd-domain` の同版のディレクトリが見つからない場合）だけを述べる。
- Claude フック定義の `env` フィールドについて調べる。Claude Code の公式スキーマにはこのフィールドがない。実機で `NODE_COMPILE_CACHE` が渡るかを確かめ、渡らなければこのフィールドを削除する。結果は PR に記載する。

## 11. ソフトガードのすり抜け経路（REQ-012 / M7）

### 11.1 実体のパスで判定する

`evaluateSingleMutation` の冒頭で、`filePath` を `safeRealpath` で実体のパスに解決する。この関数は、同じファイルの Concept Test の判定で既に使われている。保護対象の判定（`isTasksMd`、context-map、`spec_guard.protected_globs`）には、実体のパスを使う。

- ファイルが存在しない場合は、親ディレクトリを実体のパスに解決して、ファイル名を付け直す（既存の `resolvedParent` と同じ方法）。
- 実体のパスがプロジェクトの外を指す場合は、保護対象ではないとして扱う（従来どおり）。

### 11.2 `apply_patch` の `Move to`

`parsePatchSections` で、`Move to` を独立したセクションにしない。直前の `Update File` セクションに `moveTo` 属性として付ける。評価は次の2回に分ける。

1. 元ファイル: 内容が消えるものとして評価する（`Delete File` と同じ）。
2. 移動先: 移動先のディスク上の内容（新規なら空）を変更前、元ファイルに hunk を適用した結果を変更後として評価する。

AC-019 の試験には、移動先が既にある場合とない場合の両方を入れる。

### 11.3 未知のツール

`FILE_TOOLS` にも `PASS_THROUGH_TOOLS` にもないツールで、`tool_input` が `file_path`・`path`・`notebook_path` のいずれかの文字列を持つ場合は、書込として評価する。変更後の内容は、次の順で探す。

1. `content`・`new_source`
2. `edits[].newText` / `edits[].new_string`（`oldText` / `old_string` と組で `computeEditedContent` に渡す）

どちらもない場合は、内容を推定できない。このとき、保護対象のファイルなら `confirm` モードと同じ扱い（`ask`）にし、それ以外は許可する。fail-closed で止めないのは、未知の読み取り系ツール（`mcp__*__read_file` など）が `path` を持つことが多いからである。読み取り系の判定は、ツール名の末尾が `read`・`read_file`・`view`・`list`・`search` のいずれかなら許可とする。

### 11.4 試験

監査で使った 15 通りの形と、11.1〜11.3 の新しい形を `tests/v2-soft-guard.test.mjs` に追加する。v2.0.0 から続く既知の挙動（シェル系は許可）も、回帰を防ぐために固定する。

## 12. 承認文法の一本化（REQ-013 / M8）

- `mcp/sdd-forge-mcp/src/parsers/task-validation.ts` の `isApprovedShape` を削除し、`v2-readonly-core.ts` の `isApprovedValue` を import する。`tools/core.ts` には既に同じ import がある。
- 承認者の ID を抽出する `approverId` は、ID が取れない注記のときに `""` を返す（現行どおり）。抽出に失敗しても、承認の判定は変えない。
- AC-021 のパリティ試験は `tests/v2-mcp-server.test.mjs` に置き、4 系統の関数に同じ 6 入力を与える。
- MCP の `dist/index.js` を再ビルドし、freshness 検査が通ることを確かめる。

## 13. レビュー強制の主張（REQ-014 / M9）

Q4 の推奨 (b) の場合は、次の箇所を書き直す。

- ADR-0051 の Layer 3 の記述に、「改訂（2026-11）」節を追記する（本文は決定時点の記録として残す）。
- ADR-0056 の「CODEOWNERS で保護する」と「CODEOWNERS 保護下の `approved-test-retirements.json`」を、実際の保証に合わせる。実際の保証は、PR の差分として見えることと、承認 1 件（管理者はバイパス可）である。
- 本仕様の design.md 4.2 の「許可リストは `CODEOWNERS` の対象に加える」は残す。ただし、目的を「レビュー依頼の自動化」と明記する。
- `tests/` に試験を1本置く。この試験は、ruleset の `require_code_owner_review` が `false` のとき、ADR-0056 に「CODEOWNERS の保護下」という語句がないことを検査する。

(a) を選ぶ場合は、ruleset の変更と、2人目のレビュアーの確保が前提になる。ruleset の変更はリポジトリ設定の変更なので、本仕様の実装者は行わない。オーナーが行う。

## 14. `local-env-mcp`（REQ-015 / L7）

Q なし。既定は「延期を告知する」とする。削除は、`install.*` の剪定処理、CI の試験行列、`contracts/local-env-mcp-tools.v1.schema.json` に波及するので、別の仕様で扱う。CHANGELOG の v2.3.1 の節に、延期の事実と新しい予定版（オーナーが決める）を記載する。

## 15. 再発防止（REQ-016〜REQ-022）

### 15.1 保証手段の選び方

| 問題の形 | TLA+ が向くか | 採用する手段 |
|---|---|---|
| 操作の順序や組合せで不変条件が破れる（M7、TaskLock） | 向く | TLA+ で設計を検査し、同じ語彙の全探索試験で実装を検査する |
| 入力の文字列の読み方が系統で違う（M8） | 向かない（状態ではなく構文の問題） | 単一の判定関数、文法から生成した入力の差分試験、静的規則 |
| 実行環境で挙動が変わる（H1、H2） | 向かない（モデルの外にある） | 敵対環境の試験行列、実行時の自己証明 |
| 主張に検査がない、検査が空振りする（M1、M5、M6） | 向かない | 主張台帳と負例必須（CI で強制するプロセス） |
| 試験が実行されない（M4） | 向かない | 実行鮮度の検査 |

TLA+ は、REQ-016 の `GuardMediation` に限って追加する。M2（リネーム）は git の差分の状態（`A`・`C`・`D`・`M`・`R`・`T`）を全て列挙する試験で足りるので、モデルにしない。

### 15.2 `GuardMediation` モデル（REQ-016）

配置: `specs/self-verification/formal/GuardMediation.tla`、`.cfg`、`.realpath.negative.cfg`、`.move.negative.cfg`、`.unknown.negative.cfg`。書式は既存の `TaskLockMutation` に合わせる（ブール定数で挙動を切り替え、負の構成で1つずつ偽にする）。

- **定数**:
  - `ResolveRealPath`: 実体のパスで判定する
  - `EvaluateMoveDest`: `Move to` を移動先への書込として評価する
  - `EvaluateUnknownTool`: パスを持つ未知のツールを書込として評価する
- **集合**:
  - `Files = {"tasks", "staged"}`（`tasks` が保護対象）
  - `Aliases = {"alias"}`
  - `Tools = {"known", "unknown"}`
  - `Values = {"draft", "approved"}`
- **変数**:
  - `content`: 実ファイルごとの承認状態
  - `link`: 別名の参照先（初期状態で `tasks` か `staged` を非決定的に選ぶ。既存のシンボリックリンクを表す）
- **アクション**:
  - `Write(name, value, tool)`: ガードが許可した場合だけ、実体のファイルの内容を変える。Edit・Write・`write_file`・`mcp__*__write_file` に対応する。
  - `MovePatch(src, dst)`: `apply_patch` の `Update File` と `Move to` に対応する。
- **ガードの判定 `Allowed`**: 次のいずれかなら許可する。
  - 未知のツールで、`EvaluateUnknownTool` が偽
  - ガードから見て保護対象でない（`ResolveRealPath` が真なら実体で判定し、偽なら名前で判定する）
  - 承認を上げる書込ではない
- **不変条件**: `NoAgentSelfApproval == content["tasks"] = "draft"`
- **期待する結果**: 正の構成（3つの定数が全て真）は違反なし。各負の構成は `NoAgentSelfApproval` の違反で終わる。反例の長さは、`realpath` が1手（初期状態で別名がリンク）、`move` が2手（`staged` に承認を書いてから移動）、`unknown` が1手になる。この結果は設計時点の予想であり、TLC での確認は T-012 で行う。
- **`mapping.json`**: `GuardMediation` を登録する。`source` は `plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs`、`invariant` は `NoAgentSelfApproval`、`expected_violated_invariant` は `NoAgentSelfApproval` とする。`actions` には次の対応を書く。
  - `Write` → `evaluateHookPayload`（`FILE_TOOLS` と未知のツール）
  - `MovePatch` → `parsePatchSections`・`applyPatchSectionToContent`

### 15.3 実装の全探索試験（REQ-017）

配置: `tests/v2-guard-mediation-conformance.test.mjs`。

- **語彙**: `mapping.json` の `GuardMediation.actions` のキーを読み、試験の語彙（`Write`・`MovePatch`）と一致することを最初に検査する。これで、モデルと試験のどちらか一方だけが変わることを防ぐ。
- **初期状態**: 一時ディレクトリに `.git`、`specs/demo/tasks.md`（`Approval: Draft`）、`staged.md` を作る。`alias.md` は、「なし」「`tasks.md` へのリンク」「`staged.md` へのリンク」の3通りにする。
- **具体化**: 各アクションを、実際のフックの入力（JSON）に変換する。
  - `Write` は、ツール名（`Edit`・`Write`・`write_file`・`mcp__filesystem__write_file`）と対象名（`tasks`・`staged`・`alias`）と値の全組合せにする。
  - `MovePatch` は `*** Update File:` と `*** Move to:` の patch にする。
- **実行**: 長さ 3 以下の全系列について、各手をガードに渡す。exit 0 の場合だけ、その手を実際のファイルシステムに適用する。書込はリンクをたどり、移動は rename する。
- **検査**: 各手の後で、`run-sdd-gate.mjs` の `parseTaskBlock` で `tasks.md` の実体を読み、承認されていないことを確かめる。違反したら、その系列を反例として出力する。
- **規模の目安**: 1 手あたり約 26 通り（Write 24 通りと MovePatch 2 通り）× 3 手 × 初期状態 3 通りで、約 5 万系列。1 系列ごとにプロセスを起動すると時間がかかる。そのため、ガードの `evaluateHookPayload` を同じプロセスで呼ぶ。CLI を経由する端から端までの確認は、反例の系列だけで行う。
- **16.3 との統合**: 全遷移を網羅する系列は、手で列挙せず、`GuardMediation` の正の構成の状態グラフ（16.3）から生成する。上の全系列の探索は、状態グラフでは表せない「拒否された手」を確かめるために残す。

### 15.4 フック起動の敵対環境試験（REQ-018）

- **発見**: `plugins/**/hooks*.json` と `plugins/**/hooks/*.json` から、`sdd-soft-guard.mjs` を起動する全ての定義を集める。ホスト別の形式（exec 形式、bash 文字列、PowerShell 文字列、`spawnSync` の配列）を解析して、起動引数の列を取り出す。新しい形式で解析できない定義があれば、試験は失敗する（黙って飛ばさない）。
- **敵対環境**:
  - `NODE_OPTIONS=--max-old-space-size=4096`
  - `.sdd/env` に `NODE_OPTIONS=--import=./evil.mjs` と `SDD_ALLOW_SPEC_EDIT=1`
  - 下限未満の Node（CI の行列に Node 24 を1つ加える。この行ではこの試験だけを実行する）
- **合格条件**: 各環境で `process.permission` が有効であり、許可外の書込が拒否され、`evil.mjs` が実行されず、承認済み仕様の編集が止まる。Node 24 の行では、ガードが REQ-004 のとおり exit 1 で終わる。
- **静的検査**: 起動引数に `--env-file`・`--env-file-if-exists`・`--config-file`・`--experimental-config-file`・`--import`・`--require` が含まれていないことを検査する。
- **配置**: `tests/node26-ts7-optimization.test.mjs` の AC-016 を、この試験で置き換える。

### 15.5 承認判定の単一化（REQ-019）

- **静的規則**: `plugins/sdd-quality-loop/rules/` に ast-grep 規則 `approval-grammar-single-source` を追加する。正規表現リテラルや `RegExp` の引数に `Approved` を含むコードを、`v2-pure-lib.mjs` の `isApprovedValue` と `APPROVAL_LINE_RE` の定義以外では禁止する。
  - 例外（ガードの行検出用の `APPROVAL_LINE_RE`、v1 互換の .sh・.ps1）は、規則の `ignores` に理由つきで列挙する。
  - .sh・.ps1 は ast-grep の対象外なので、`check-workflow-state` 系の v1 スクリプトは、例外として明記するにとどめる。
- **差分試験**: `tests/v2-approval-grammar-parity.test.mjs`。文法の断片を組み合わせて、入力を生成する。
  - 行頭: なし・空白・`- `・`**`
  - キー: `Approval`・`approval`・`APPROVAL`
  - 区切り: `:`・`:**`・`**:`
  - 値: `Approved`・`approved`・`` `Approved` ``・`**Approved**`・`Approved (owner)`・`Approved (2026-11-01 owner)`・`Approved (alice 2026-11-01T00:00:00Z)`・`Approved now`・`Draft`

  生成した全ての入力について、次の4系統の判定が一致することを検査する。
  - ゲート（`parseTaskBlock`）
  - 計画（`parseTasksSummary`）
  - MCP（`parseTaskState`。CI で `tsconfig.test.json` からビルドしたモジュールを使う）
  - ソフトガード（`countPrimaryApprovals` の増分）

  MCP のビルドがない場合は、`SDD_REQUIRE_MCP_BUILD=1` のときに失敗する（スキップで合格させない）。

### 15.6 主張台帳（REQ-020）

`contracts/claims.json` の形式:

```json
{ "schema": "sdd-claims/v1",
  "claims": [
    { "id": "C-0001",
      "source": "CHANGELOG v2.3.1 / Security",
      "statement": "Every hook launches with the Node permission sandbox, including when NODE_OPTIONS is set.",
      "verified_by": ["tests/v2-hook-launch-adversarial.test.mjs"],
      "negative": { "suite": "tests/v2-hook-launch-adversarial.test.mjs", "case": "AC-026 hook without flags", "must": "fail" },
      "audit": ["H1"] } ] }
```

検査は `scripts/check-claims.mjs` が行い、`test-lifecycle-check` ジョブで実行する。

1. **ID の付与**: CHANGELOG の v2.3.1 以降の節の各項目に `[C-NNNN]` があり、台帳に存在する。ADR は、決定の節の各項目に同じ ID を付ける。
2. **実行の確認**: `verified_by` の全スイートが、`verification-catalog-status.mjs` の判定で `run`（CI で実行される）である。
3. **非空の確認**: `negative` の試験ケースを実行して、失敗することを確かめる。負例は、検査を壊した状態（例: `triggers` を空にする、フックから権限フラグを外す）を一時ディレクトリに作り、その状態で検査を実行して不合格になることを確かめる試験として書く。
4. **既存の主張**: v2.3.0 以前の主張は遡って ID を付けない。ただし、本監査の指摘に関わる主張（M1・M5・M6・M9 の対象）は、台帳に登録する。

### 15.7 実行鮮度（REQ-021）

- 週次の `full-regression.yml`（6 章）は、スイートごとの結果を `reports/verification/suite-runs.json` として成果物に出す。リポジトリにはコミットしない。
- `publish-release.yml` は、直近の `full-regression.yml` の成果物を取得する。そこに、退役していないスイートが全て含まれ、全ての実行日時が 14 日以内であることを確かめる。
- 成果物を取得できない場合（実行されていない、期限切れなど）は、リリースを止める（fail-closed）。

### 15.8 監査の再生とリリースの関門（REQ-022）

- **監査再生スイート**: `tests/v2-audit-replay-2026-11.test.mjs`。本監査で使った再現を、指摘の ID を名前に含む試験ケースにする。
  - 例: `H1: NODE_OPTIONS keeps the sandbox`、`M2: renaming a test out of tests/ needs a retirement`、`M7a: symlink alias`
  - 再現できない指摘（M9 の設定、L8）は、理由を書いた `todo` にする。`todo` は合格として数えない。
- **独立レビューの記録**: `reports/reviews/release-<version>.md` に、レビュアーの種類、対象のコミット SHA、`VERDICT:` 行を記録する。`VERDICT:` の読み方は、既存の #835 の規則に従う。
- **関門**: `publish-release.yml` の既存の CI 合格確認の後に、次の4段階を追加する。どれか1つでも欠けたら、リリースせずに停止する。
  1. `check-claims.mjs`
  2. 実行鮮度の検査
  3. 監査再生スイート
  4. 独立レビューの記録の確認（記録が対象のコミット SHA と一致し、判定が `PASS`）

## 16. TLA+ と TLC の活用（REQ-023〜REQ-027）

2026-11-29 の調査で、リポジトリの 7 モデルが使っていたのは、cfg の `SPECIFICATION`・`CONSTANT`・`INVARIANT`・`CHECK_DEADLOCK` だけだった。公平性（`WF_`・`SF_`）、`PROPERTY`、`SYMMETRY`、`TLCGet`、`-coverage`、`-dumpTrace` はいずれも使っていない。本章は、7.1 で固定するナイトリー版の機能を使って、検査の確かさを上げる。

### 16.1 終了コードと機械可読な出力で合否を判定する（REQ-023）

- 現状: `run-formal-gate.mjs` は、`Invariant (\w+) is violated\.` と `Model checking completed\. No error has been found\.` という英文の正規表現で合否を判定している。TLC の文言が変わると、黙って誤判定する。
- 変更:
  - 合否は終了コードで判定する。0 は合格、12 は安全性の違反とする（どちらも確認済み）。13（活性の違反）や 11（デッドロック）など、その他の値の意味は、実装時に `tlc2/output/EC.java` から取り、表として持つ。表にない終了コードは、ゲートの失敗にする（fail-closed）。
  - 違反した不変条件の名前は、`-tool` のメッセージ（メッセージコードつきの出力）から取る。
  - `-generateSpecTE` は渡さない。ナイトリー版の `-help` には載っていない（受け付けはした）。代わりに `-noGenerateSpecTE` と `-dumpTrace json <file>` を渡し、反例を JSON で証跡に残す。
  - 証跡に、TLC の版の文字列（`TLC2 Version …`）を記録する。7.1 の固定値と違えば失敗する。

### 16.2 空振りの検出（REQ-024）

- **アクションの網羅率**: 正の構成を `-coverage 1` で実行し、遷移数が 0 のアクションがあれば失敗にする。
  - 判定には、カバレッジ行 `<Action …>: distinct:total` の **total** を使う。distinct が 0 なのは「既知の状態にしか遷移しない」という意味で、正常である。
  - 2026-11-29 に 7 モデルで測定し、遷移数が 0 のアクションと、評価されない部分式は、どちらも 0 件だった。
- **状態数の下限**: 各モデルに、定数レベルの演算子 `MinStatesReached == TLCGet("stats").distinct >= <下限>` を置き、`-postCondition <Model>!MinStatesReached` で検査する。
  - 下限は、現在の状態数の 80% とする（例: GateLifecycle は 38 状態なので 30）。下限を変えるには、`mapping.json` の `min_distinct_states` を更新する。
  - `TLCGet("stats")` が `-postCondition` の中で使えることは、実装時に確認する。

### 16.3 状態グラフからの適合試験（REQ-025）

`formal-trace.mjs` のトレース再生は、`mapping.json` に `trace` があるモデル（TaskLock・GateLifecycle）にしか使われていない。これを2つの方向で広げる。

- **モデルから実装へ（全遷移の網羅）**:
  - 正の構成を `-dump dot,actionlabels <file>` で実行し、ラベル付きの全状態グラフを得る（GateLifecycle で 38 状態・49 遷移を確認した）。
  - 各遷移を少なくとも1回通る系列の集合を、初期状態からの最短経路で作る。
  - 各系列を、モデルごとのドライバで実装に適用する。各手の後で、実装の状態を `mapping.json` の `trace.fields` に射影し、グラフの節点の状態と比べる。
  - ドライバは `tests/formal-drivers/<Model>.mjs` に置く。ドライバのアクション名と `mapping.json` の `actions` のキーが一致しなければ、試験は失敗する。
- **実装からモデルへ（トレース検証）**: 既存の `formal-trace.mjs` の再生を、残りの 5 モデルにも広げる。`mapping.json` の `trace.fields` と `actor_actions` を追加し、実装の試験が出力するトレースを TLC で再生する。
- **15.3 との関係**: `GuardMediation` の全探索試験（15.3）も、手で語彙を列挙する代わりに、この状態グラフから系列を作る。そのため、語彙を手で照合する検査は不要になる。
- **Quint を採用しない理由**: Quint の `quint run --mbt` と ITF トレースでも、同じことはできる。しかし次の理由で、本仕様では採用しない。
  - TLC の状態グラフの方が網羅的である（Quint はランダムなシミュレーション）。
  - 既存の 7 モデルと負の構成の規約をそのまま使える。
  - TS 向けの quint-connect はコミュニティ製で、追加の依存（Zod・Effect）があり、ゼロ依存の方針に合わない。
  - 状態空間が大きくなって全状態グラフが扱えなくなった時点で、改めて検討する。

### 16.4 時相の性質（REQ-026）

実装が「いつか必ず起きる」ことを主張している箇所に、公平性と `PROPERTY` を追加する。対象は次の2つとする。

| モデル | 性質（案） | 公平性 | 負の構成 |
|---|---|---|---|
| TaskLock | 期限が切れたロックは、いずれ誰かが取り戻すか、解放される（`holder # "none" /\ ~leaseActive ~> leaseActive \/ holder = "none"`） | `WF_vars(\E o \in Owners : ReclaimStale(o))` | 公平性を外した構成。活性の違反（exit 13）を期待する |
| GateLifecycle | 修理のループは、上限の回数でいずれ終わる（`<>(終端の状態)`） | 修理・再実行のアクションに `WF_vars` | 上限を外した構成。活性の違反を期待する |

- 性質の式は案である。実装時に、モデルの変数名と、実装の主張（ADR-0054・#1001）に合わせて確定する。
- `SYMMETRY` と活性の検査は、組み合わせると結果が健全でなくなる。そのため、活性を検査する構成では `SYMMETRY` を使わない（TLC も警告を出す）。

### 16.5 規模を上げた検査（REQ-027）

- 各モデルの、所有者・ワーカー・タスクなどの集合を `CONSTANT` に出す。PR 用の構成（現行の大きさ）と、週次用の構成（例: 所有者 4、ワーカー 4）を分ける。
- 週次用の構成では、`SYMMETRY Permutations(Owners)` などで対称な状態をまとめる。
- 週次の `full-regression.yml` で、次の2つを実行する。
  - 週次用の構成での全状態の検査（時間の上限は 30 分）
  - `-simulate num=10000 -depth 50 -seed <日付から決めた値>` によるランダムな深い探索

  シードは証跡に残し、違反が出たら同じシードで再現できるようにする。
- 調査では、`-simulate` で `-invlevel` を使った系列の生成は、シードを変えても同じ系列になった（原因は未調査）。系列の生成には使わず、16.3 の状態グラフを使う。

## 17. 影響範囲

| 変更 | 影響 | 回避策 |
|---|---|---|
| `.sdd/env` を読まない | `.sdd/env` で `SDD_ALLOW_SPEC_EDIT` などを設定していた利用者に影響する | ホストのプロセス環境で設定する。CHANGELOG の Breaking 節に記載する |
| Node 下限未満で exit 1 | Node 22・24 の利用者に毎回エラーが表示される | Node 26.13 以上に上げる |
| `ci_jobs` の削除 | `ci_jobs` を読んでいる箇所に影響する | 削除の前に `rg ci_jobs` で参照を全て洗い出し、同じコミットで直す |
| 未知のツールを評価する（M7） | ファイルパスを持つ MCP ツールで、保護対象への書込が `ask` か `deny` になる | 人間が承認するか、ガードの外で編集する |
| リリースの関門（REQ-022） | 週次ジョブの停止や独立レビューの未記録で、リリースが止まる | 週次ジョブを手動で再実行する。レビューを記録する |
| TLC をナイトリー版に固定（7.1） | 更新が手作業になる | 7.1 の手順を `docs/operations/release-checklist.md` に記載する |
| 時相の性質と規模の拡大（16.4・16.5） | CI と週次ジョブの時間が延びる | PR では現行の規模、週次では拡大した規模、と分ける |
| 承認判定の静的規則（REQ-019） | 既存の v2 コードに例外の登録が必要になる | 規則の `ignores` に理由つきで登録する |
| MCP の承認文法の一本化（M8） | 従来は `approval-invalid` だった注記つきの承認が、承認として数えられる | なし（主張どおりの挙動になる） |
