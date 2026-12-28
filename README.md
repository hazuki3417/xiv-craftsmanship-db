
## 前提

コンテナ運用のためコンテナを削除したらテーブルやデータはすべて削除されます。ボリュームを永続化をする方法もありますが、マイグレーションが必要になる可能性が高いためやりません。構築しているサービスはクライアントからのデータインプットがなく、データセットを構築し、そのデータを利用したサービスを提供するシステムです。そのため手間をかけてマイグレーションをする必要性がありません。

## ローカル開発環境

| 設定ファイル | 用途 |
| --- | --- |
| `compose.yaml` | GHCRのDBイメージを使用する基本構成。既定タグは `develop` |
| `compose.override.yaml` | ローカル開発用の自動上書き設定。現在のDockerfile・スキーマ・seedから `xiv-craftsmanship-db:local` をビルドし、pullしない |
| `compose.tasks.yaml` | データ収集・取込・ダンプなどのタスク実行環境 |

ローカルでビルド・起動する場合はファイルを指定しません。Docker Composeが `compose.yaml` と `compose.override.yaml` を読み込みます。

```sh
docker compose build xiv-craftsmanship-db
docker compose up -d --wait --wait-timeout 720
```

初期化完了後、ホストの `127.0.0.1:5432` にユーザー・パスワード・DB名をすべて `example` として接続できます。API側で同じポートのDBを起動している場合は先に停止してください。

API・Webと組み合わせてローカルDBを使用する場合はDBを起動せず、ビルドしたイメージをAPI側で使用します。[API側のローカル開発手順](https://github.com/hazuki3417/xiv-craftsmanship-api/blob/develop/docs/local-development.md)を参照してください。

イメージやスキーマ・seedを変更する場合は、必要なデータを退避してから次を実行し、イメージを再ビルドして起動し直します。この操作ではローカルDBのデータが削除されます。

```sh
docker compose down -v
docker compose up -d --build --wait --wait-timeout 720
```

公開済みDBへ切り替える場合も、必要なデータを退避してから `docker compose down -v` を実行し、`docker compose -f compose.yaml up -d --wait --wait-timeout 720` で起動します。

### スキーマ構成のみexport

基本的にDB Clientを利用してDB設計をします。設計した内容をコミットするためにスキーマ情報をファイル出力し、そのファイルをコミットするように運用します。


ローカルDBを起動してから実行してください。
```sh
docker compose exec -T xiv-craftsmanship-db pg_dump -U example -d example --schema-only > data/initialize/schema.sql
```

**補足**
ビューやプロシージャもスキーマに含むため、一緒にexportされます。

### データのみexport

データセットを提供するシステムのため、データセットもファイル出力し、コミットするように運用します。
データセットは行数が多くなることが想定されるため、テーブル単位で出力します。

```sh
docker compose exec -T xiv-craftsmanship-db pg_dump -U example -d example -t {table-name} --data-only --column-inserts --inserts > {table-name}.sql
```

## タスク実行環境

`compose.tasks.yaml` はGitHub Actionsや手動コマンドから一時的な処理を実行するための設定です。現在は従来どおりGHCRのDB・scrapingイメージの `latest` を使用します。ローカル開発用の `compose.yaml` とはComposeプロジェクトを分けます。

| サービス | プロファイル | 用途 |
| --- | --- | --- |
| `xiv-craftsmanship-db` | `database` | データの取込・ダンプに使用するDB |
| `scraping` | `scraping` | データ収集・取込バッチの実行 |

すべてのサービスにプロファイルがあるため、タスク用Composeはプロファイルやサービスを指定せずに `up` を実行しても起動されません。タスク実行時は `-f` と `--profile` を明示します。

収集処理を単独で実行するときはDBを起動せず、処理終了後にコンテナを削除します。

```sh
docker compose -f compose.tasks.yaml --profile scraping pull scraping
docker compose -f compose.tasks.yaml --profile scraping run --rm scraping /app/dist/scraping/items/main.js materials 7.1
```

DBへの取込・ダンプを実行するときは、必要な期間だけDBを起動します。初期化はTCP Healthcheckで確認されます。DBはホストにポートを公開せず、自動再起動も設定しません。同じComposeプロジェクト内の取込バッチからサービス名で接続します。

```sh
docker compose -f compose.tasks.yaml --profile database up -d --wait --wait-timeout 720 xiv-craftsmanship-db
docker compose -f compose.tasks.yaml --profile database exec -T xiv-craftsmanship-db pg_isready -h 127.0.0.1 -U example -d example
```

手動で起動したタスク用環境は、必要なデータを出力してから `docker compose -f compose.tasks.yaml --profile '*' down -v` で削除します。このコマンドはタスク用DBのデータを削除します。GitHub Actionsではジョブ終了時に実行環境が破棄されるため、個別の削除処理は追加しません。

3層結合テストではWeb側の専用Composeで公開済みタグを指定します。

## 分類属性と最終処理

items.is_craftable / is_crystal は全データから導出する NOT NULL boolean。個別の投入処理では確定せず、全 items / recipes / item_tree を投入後に data/initialize/finalize.sql を実行する。既存ダンプの列指定 INSERT は新規属性の DEFAULT false を使用できる。最終処理はトランザクション内で属性を再算出し、分類の矛盾と親アイテム不整合を検証して crafts を更新する。再実行時には消失した関係も false へ戻る。データ更新時は全投入完了後に同じ最終処理を実行すること。

CI は実際の既存 seed での DB 初期化・分類検証と、小規模 fixture による再計算・不整合拒否を確認する。ID や null レベルを分類処理で書き換えない。

### 共通最終処理

初期構築とアイテム・レシピの増分取込は共通の `public.finalize_catalog()` を使用する。取込と分類再計算、crafts 更新は同一トランザクション。分類属性の排他制約を維持し、同一アイテム・ジョブの別 recipe_id を許容する。データセットはスキーマとseedから再構築する。

## ブランチ運用

- `develop` はデフォルト・開発基準ブランチ。作業ブランチは原則ここから作成し、通常の PR も `develop` に向ける。
- `main` はリリース用。通常のリリースは `develop` → `main` の PR とし、直接の開発コミットは行わない。
- 通常のPRは適用されるCIの成功を確認し、手動でマージする。DependabotのPRは後述の条件を満たす場合に限り自動マージする。
- マージ済みの作業ブランチは原則削除する。
- コンテナイメージの公開先は GHCR に統一する。データ生成・イメージ公開の詳細は各ワークフローに従う。

## GHCR イメージ公開

DB イメージは develop での GHCR Images の手動実行、または main に対する正式 Release で、Quality Gate の成功後に公開する。PRではビルドと検証のみを実行し、イメージは公開しない。公開するSHAタグ、developタグ、バージョンタグ、latestタグの扱いは [リリース手順](docs/release.md) を参照する。3層結合テストでは公開済みのタグを直接指定する。GHCRへの公開と本番環境へのデプロイは別工程。

Scraping はデータセット構築用の独立したツールであり、アプリケーションの実行環境・3層結合テストには含めない。既存のデータ生成 Actions が参照する scraping イメージ（latest / SHA）は独立した `publish-scraping-tool.yml` で公開する。mainのソース、依存関係、Dockerfile、ビルド設定または公開ワークフローの変更時と、mainでの手動実行時に、Scraping Validationが成功した場合だけ公開する。データ収集・取込・ダンプは独立したデータ生成ワークフローで行う。

## 3層結合テストとCI

[Web側の結合テスト手順](https://github.com/hazuki3417/xiv-craftsmanship-web/blob/develop/docs/integration-testing.md) を参照する。公開済みDBイメージをAPI/Webと組み合わせ、代表データによるSmoke・ブラウザE2Eを実行する。テストごとにseedから初期化する。開発用イメージ公開は手動、mainの公開条件は各ワークフローに従う。イメージ更新によるE2E起動・リポジトリ間の自動実行連携は行わない。

| ワークフロー | 実行条件・責務 |
| --- | --- |
| Quality Gate | develop/main向けの全PR、手動、イメージ公開・リリース前に検証を集約 |
| Database Validation | 取込バッチのコンパイル、DBイメージのビルド、seed初期化・分類検証 |
| Scraping Validation | scrapingイメージのビルド、エントリポイント・実行時依存の確認（外部サイトへのアクセスなし） |
| Release Workflow Validation | Actionsの構文、リリーススクリプト、CI判定の回帰テスト |
| CodeQL | develop/main向けPR、push、定期実行 |
| Dependabot Auto-merge Policy | develop向けの全PRで自動マージ条件を判定 |
| GHCR Images | developでの手動公開 |
| Build items db / Build recipes db | 作業ブランチでの手動データ生成・取込・ダンプ |
| Publish scraping tool to GHCR | mainの対象差分push、mainでの手動公開 |

### データ生成時のブランチ

developのPR必須ルールを有効にするため、データ生成ワークフローからdevelop/mainへの直接pushは禁止する。

1. developからデータ更新用の作業ブランチを作成する。
2. Actionsで `Build items db` と必要に応じて `Build recipes db` をその作業ブランチに対して手動実行する。同じブランチに書き込むため順番に実行する。
3. ダンプのコミットが作業ブランチにpushされた後、develop向けのPRを作成する。Quality GateとCodeQLの成功を確認し、手動でマージする。

## PRのCI発火条件

`Quality Gate` はdevelop/main向けの全PRで実行される。差分に応じて各検証が実行され、最後の `Quality Gate Result` が必要なジョブの成功と不要なジョブのスキップを確認する。変更パスが判定できない場合、CI/CDの設定を変更した場合、手動実行とリリース前の呼び出しでは全検証が実行される。READMEなどのドキュメントだけのPRではDBとscrapingのビルドは実行されない。

パスの設定は `.github/config/path-filters.json`、検証スクリプトは `scripts/ci/` に置く。PRからデータ生成やイメージ公開は実行されない。

## ワークフローの追加方針

一時的な動作確認や検証のみを目的とする GitHub Actions ワークフローの新設を禁止する。検証後に削除する前提の場合や、作業ブランチ内だけで使用する場合も対象とする。ワークフローを削除しても Actions タブの一覧に登録情報が残る場合があるため、短期の検証のために不要なワークフローを登録しない。

- 検証にはローカル実行、既存の CI・手動実行ワークフロー、作業ブランチ上のテストコードを利用する。
- ワークフロー自体を変更する場合は、変更対象のワークフローの実行結果を確認する。
- 継続的な CI/CD・運用に必要なワークフローを新設する場合は、目的と既存のワークフローで代替できない理由を提示し、事前に承認を得る。

## Dependabotの自動マージ

develop向けの同一リポジトリ内のDependabot PRだけを対象とする。次の更新を自動マージの候補とする。

- npm（`/app`）: 安定版の直接依存のpatch/minor。変更ファイルは `app/package.json` と `app/package-lock.json` のみ。ブラウザとの組み合わせを確認する必要がある `puppeteer-core` は対象外。
- GitHub Actions: 安定版の直接依存のpatch/minor。変更は既存のActionの40桁SHA参照の更新のみ。`dependabot/fetch-metadata` と自動マージワークフロー自身の変更は対象外。
- Docker: PostgreSQLのバージョンやAlpineの組み合わせ、scrapingのブラウザと実行パスを確認する必要があり、ベースイメージもdigest固定されていないため手動レビュー対象。

major、0.x、プレリリース、ダウングレード、間接依存を含む更新、不明なメタデータ、ドラフト、管理者による追加変更は自動マージしない。グループ内の全更新が条件を満たす必要がある。マージ方法はmerge commitを使用する。mainへの自動マージやイメージ公開は実行されない。

### 更新確認の頻度

npmは平日（月〜金）の10:00に更新を確認する。GitHub Actionsは毎週月曜日の09:30、DB用Dockerイメージは10:30、スクレイピング用Dockerイメージは11:00に更新を確認する。時刻は日本時間とする。スケジュールはエコシステム単位で設定されるため、npmの手動レビュー対象も平日に確認される。PR上限は各設定5件を維持する。

### 初回のGitHub設定

初回導入時は設定変更のPRを検証してdevelopにマージした後、以下を設定する。設定されていない状態では自動マージは開始されない。

1. Settings > General > Pull Requests で **Allow auto-merge** を有効にする。
2. Settings > Rules > Rulesets の `default` で Require a pull request before merging（承認数0、merge commit可）と Require status checks to pass を有効にし、Require branches to be up to date before merging を有効にする。GitHub Actionsをチェックのソースに指定し、以下の3チェックを必須にする。
   - `Quality Gate Result`
   - `Analyze JavaScript/TypeScript`
   - `Dependabot Auto-merge Policy`
3. Settings > Secrets and variables > Actions > Variables で repository variable `DEPENDABOT_AUTO_MERGE_ENABLED` を `true` にする。既存のPRはDependabotの再作成・更新等で判定を再実行する。

自動マージワークフローはdevelopの必須チェックが揃っていることを確認してからGitHubのnative auto-mergeを設定する。変数を設定しなければ新しい自動マージは要求されない。運用を停止する場合、既に自動マージが有効になったPRの設定も解除する。

ローカルでのポリシーとQuality Gateのテスト:

```sh
bash scripts/ci/test-dependabot-policy.sh
bash scripts/ci/test-path-filters.sh
```
