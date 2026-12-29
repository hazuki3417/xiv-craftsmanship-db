# モーエンツールのレシピ追加（一時対応）

このブランチ専用の手順。通常のレシピ取得・投入やGitHub Actionsの設定は変更しない。
developへはマージしない。

## 収集

利用規約と robots.txt を確認し、取得が認められる場合に実行する。

取得対象は日本語版エオルゼアデータベースの以下のURL。カテゴリを固定し、
`category2` のみを木工師（0）から調理師（7）まで切り替える。

```text
https://jp.finalfantasyxiv.com/lodestone/playguide/db/recipe/?category2=6&category3=c7&category4=55
```

パッチによる絞り込みは行わない。各ジョブの総件数をもとに全ページを取得する。
8ジョブすべての取得件数とレシピIDの重複を検証し、結果をJSONにまとめる。
途中でエラーが発生した場合はデータを出力しない。

リポジトリのルートで実行する。公開済みイメージではなく、このブランチのコードから
ビルドしたイメージを使用する。

```sh
docker compose -f compose.moen-tools.yaml build
# 外部サイトにアクセスせずにChromeの起動を確認する。
docker compose -f compose.moen-tools.yaml run --rm -T scraping \
  /app/dist/temporary/moen-tools/scrape.js --check-browser
mkdir -p app/datastore/recipes
docker compose -f compose.moen-tools.yaml run --rm -T scraping \
  /app/dist/temporary/moen-tools/scrape.js \
  > app/datastore/recipes/moen-tools.json.tmp &&
mv app/datastore/recipes/moen-tools.json.tmp app/datastore/recipes/moen-tools.json
```

Chromeはコンテナ内のPuppeteerキャッシュから取得される。キャッシュ内に複数の
Chromeがある場合は、実行ファイルを環境変数 `PUPPETEER_EXECUTABLE_PATH` で指定する。

収集が正常終了した場合のみ、次の手順へ進む。

## 投入

専用のローカルDBを、このブランチのスキーマとseedから初期化する。
既存環境に接続せず、DBのポートもホストに公開しない。

```sh
docker compose -f compose.moen-tools.yaml up -d --wait --wait-timeout 720 xiv-craftsmanship-db
```

まずは投入予定件数を確認する。指定がない場合は全処理後にロールバックされる。

```sh
docker compose -f compose.moen-tools.yaml run --rm -T scraping \
  /app/dist/temporary/moen-tools/import.js /app/datastore/recipes/moen-tools.json
```

結果に問題がなければ、`--apply` を指定する。

```sh
docker compose -f compose.moen-tools.yaml run --rm -T scraping \
  /app/dist/temporary/moen-tools/import.js /app/datastore/recipes/moen-tools.json --apply
```

- 登録済みのレシピIDはスキップする。完成品またはジョブが異なる場合はエラーになる。
- 未登録のレシピと素材・クリスタルの関連だけを追加する。
- 完成品・素材・クリスタルが未登録の場合は、追加せずにエラーになる。
- 8ジョブ分の追加と `public.finalize_catalog()` は同一トランザクションで処理される。
- 失敗した場合はすべてロールバックされる。既存のレシピや素材は更新・削除されない。

## ダンプ（必要な場合）

投入結果はコンテナ内に保持される。DBを削除する前に、必要に応じてダンプを出力する。
既存のseedは上書きせず、Gitの管理対象外のディレクトリに出力する。
収集データやダンプをこのブランチにコミットする手順は含めない。

```sh
docker compose -f compose.moen-tools.yaml exec -T xiv-craftsmanship-db \
  pg_dump -U example -d example --data-only --table=recipes --column-inserts --inserts \
  > app/datastore/recipes/moen-tools.recipes.sql
docker compose -f compose.moen-tools.yaml exec -T xiv-craftsmanship-db \
  pg_dump -U example -d example --data-only --table=item_tree --column-inserts --inserts \
  > app/datastore/recipes/moen-tools.item_tree.sql
```

保存したデータの確認後、専用DBを削除できる（コンテナ内のデータは削除される）。

```sh
docker compose -f compose.moen-tools.yaml down -v
```

## オフラインテスト

```sh
cd app
npm ci
npm run build
node --test tests/temporary/moen-tools.test.mjs
```

テストは外部サイトや実際のDBに接続しない。
