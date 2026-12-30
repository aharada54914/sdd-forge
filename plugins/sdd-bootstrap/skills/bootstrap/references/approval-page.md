# 承認ページ（ADR-0057）

人が `tasks.md` を手で書き換える代わりに、図解付きのページで承認できるようにする。手書きの承認も引き続き有効。

## 作る

1. `specs/<feature>/approval/<T-NNN>.json` を書く。

   ```json
   {
     "title": "何を変えるか（1行）",
     "summary": "承認すると何が起きるか",
     "figures": [
       { "type": "flow", "title": "変更後の流れ",
         "steps": [{ "text": "今までと同じ手順" }, { "text": "変わる手順", "changed": true }] },
       { "type": "image", "title": "画面の変更点", "src": "approval/screen.png",
         "width": 1280, "height": 720, "source": "実画面",
         "boxes": [{ "x": 40, "y": 100, "w": 300, "h": 60, "note": "ここを変える" }],
         "arrows": [{ "x1": 500, "y1": 400, "x2": 340, "y2": 160, "note": "次にここへ進む" }] }
     ],
     "risks": ["承認前に知るべきこと"]
   }
   ```

   - 図は1点以上載せる。載せられない場合は `noFigureReason` に理由を書く。
   - 赤は変更・追加。実画面でない画像は `source` を `再現` か `イメージ` にする。
   - 秘密情報が写った画像は使わない。外部に出せない仕様は `"publish": "local-only"` を書く。

2. 生成する。

   ```bash
   node "<installed-root>/plugins/sdd-quality-loop/scripts/v2/render-approval-page.ts" --feature "<feature>" --task "<T-NNN>" --root "<repo-root>"
   ```

## 見せる

出力の `PUBLISH:` 行が `local-only` なら公開せず、生成した HTML のパスを伝える。それ以外は実行中のサービスで表示先を選ぶ。

- Claude: Artifacts に本人のみ閲覧で公開する（`comments` capability を宣言する）。
- Codex: Sites に本人のみ閲覧で公開する。
- どちらも使えない: 生成した HTML を開いてもらう。それも無理ならチャットに同じ内容を書く。

## 記録して始める

承認の1行は `SDD承認 <feature>/<T-NNN> rev:<8桁>`。

- ページのボタンからコメントで届いた場合: コメント全体がこの1行であることを確かめ、次を実行して実装を始める。`--line` には届いた文字列をそのまま渡し、自分で組み立てない。

  ```bash
  node "<installed-root>/plugins/sdd-quality-loop/scripts/v2/record-approval.ts" --line "<届いた1行>" --thread "<コメントのID>" --root "<repo-root>"
  ```

- 会話に貼られた場合: 入力フックが記録して結果を知らせる。
- `SDD差し戻し` が届いた場合: 何も記録せず、理由に沿って仕様を直し、ページを作り直す。
- `stale-rev` が出た場合: 仕様が変わっている。ページを作り直して承認を取り直す。

## 後で確かめる

`specs/<feature>/approval/<T-NNN>.record.json` の `thread` がコメント ID の場合、そのスレッドの最初のコメントが (a) ページ所有者のもので、(b) Claude へ送られ、(c) 本文が記録の `rev` を含む承認の1行であることを確認する。ページのボタンから送ったコメントは `sent_by_user: false` になるので、この値は条件にしない。これは抑止であり、本人の証明ではない。
