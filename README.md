
## 前提

コンテナ運用のためコンテナを削除したらテーブルやデータはすべて削除されます。ボリュームを永続化をする方法もありますが、マイグレーションが必要になる可能性が高いためやりません。構築しているサービスはクライアントからのデータインプットがなく、データセットを構築し、そのデータを利用したサービスを提供するシステムです。そのため手間をかけてマイグレーションをする必要性がありません。

### スキーマ構成のみexport

基本的にDB Clientを利用してDB設計をします。設計した内容をコミットするためにスキーマ情報をファイル出力し、そのファイルをコミットするように運用します。


起動していないとき
```sh
docker compose run --rm xiv-craftsmanship-db pg_dump -U example -d example --schema-only > data/initialize/schema.sql
```

起動中のとき
```sh
docker compose exec xiv-craftsmanship-db pg_dump -U example -d example --schema-only > data/initialize/schema.sql
```

**補足**
ビューやプロシージャもスキーマに含むため、一緒にexportされます。

### データのみexport

データセットを提供するシステムのため、データセットもファイル出力し、コミットするように運用します。
データセットは行数が多くなることが想定されるため、テーブル単位で出力します。

```sh
docker compose run --rm xiv-craftsmanship-db pg_dump -U example -d example -t {table-name} --data-only --column-inserts --inserts > {table-name}.sql
```

## 分類属性と最終処理

items.is_craftable / is_crystal は全データから導出する NOT NULL boolean。個別の投入処理では確定せず、全 items / recipes / item_tree を投入後に data/initialize/finalize.sql を実行する。既存ダンプの列指定 INSERT は新規属性の DEFAULT false を使用できる。最終処理はトランザクション内で属性を再算出し、分類の矛盾と親アイテム不整合を検証して crafts を更新する。再実行時には消失した関係も false へ戻る。データ更新時は全投入完了後に同じ最終処理を実行すること。

CI は実際の既存 seed での DB 初期化・分類検証と、小規模 fixture による再計算・不整合拒否を確認する。ID や null レベルを分類処理で書き換えない。

### 共通最終処理

初期構築とアイテム・レシピの増分取込は共通の `public.finalize_catalog()` を使用する。取込と分類再計算、crafts 更新は同一トランザクション。分類属性の排他制約を維持し、同一アイテム・ジョブの別 recipe_id を許容する。データセットはスキーマとseedから再構築する。

## ブランチ運用

- `develop` はデフォルト・開発基準ブランチ。作業ブランチは原則ここから作成し、通常の PR も `develop` に向ける。
- `main` はリリース用。通常のリリースは `develop` → `main` の PR とし、直接の開発コミットは行わない。
- 適用される CI の成功と明示的な承認を確認してからマージする。
- マージ済みの作業ブランチは原則削除する。
- コンテナイメージの公開先は GHCR に統一する。データ生成・イメージ公開の詳細は各ワークフローに従う。

## Dockerイメージの構築

DBとScrapingは責務別のDockerfileを利用し、環境別の構築方式は持たない。各Dockerfile専用のDockerfile.dockerignoreで、DBにはdata/、Scrapingにはappのビルドに必要なソースと依存関係定義だけを渡す。PostgreSQLは16系Alpineを維持し、マイナー更新の検証を行う。ベースイメージDigestの固定はCIで実在Digestを確認した上で対応する。

DBのinit.shは全SQL成功後にPGDATA/.seed-completeを作成する。Health Checkは完了マーカーとTCP readinessの両方を確認する。初期化に失敗したデータ領域は再起動してもhealthyにならない。旧イメージで初期化済みのデータ領域にはマーカーがないため、新イメージへの更新時は新規データ領域でseedを再投入する。既存のIaC側の完了マーカー処理との互換性は維持する。

## GHCR イメージ公開

DB イメージは main の push または develop/main からの手動実行で、Database Validation 成功後に GHCR へ公開する。公開対象コミットの SHA タグと develop（最後に公開した開発用イメージ）/latest（main）を用意する。PR はビルド検証のみで push しない。再実行で SHA タグが更新される可能性がある。3層結合テストではタグを直接指定する（既定 develop、必要時は SHA タグ等）。digest の事前解決は行わず、実際に起動した Image ID / RepoDigests を Smoke Test で記録する。パッケージの可視性・参照権限は GHCR 側で管理する。GHCR への公開と本番環境へのデプロイは別工程。

Scraping はデータセット構築用の独立したツールであり、アプリケーションの実行環境・3層結合テストには含めない。既存のデータ生成 Actions が参照する scraping イメージ（latest / SHA）は独立した `publish-scraping-tool.yml` で公開する。main の対象ファイル変更時または main での手動実行に限定する。データ収集・取込・ダンプは独立したデータ生成ワークフローで行う。

## 3層結合テストとCI

[Web側の結合テスト手順](https://github.com/hazuki3417/xiv-craftsmanship-web/blob/develop/docs/integration-testing.md) を参照する。公開済みDBイメージをAPI/Webと組み合わせ、代表データによるSmoke・ブラウザE2Eを実行する。テストごとにseedから初期化する。開発用イメージ公開は手動、mainの公開条件は各ワークフローに従う。イメージ更新によるE2E起動・リポジトリ間の自動実行連携は行わない。

| ワークフロー | 実行条件・責務 |
| --- | --- |
| Database Validation | develop/main向けPR、手動、GHCR公開前のseed・分類検証 |
| GHCR Images | 対象差分のPRでビルドのみ、mainへのpushまたはdevelop/mainの手動公開 |
| Build items db / Build recipes db | 手動データ生成・取込・ダンプ |
| Publish scraping tool to GHCR | 対象差分のPRでビルドのみ、mainの対象差分push、mainの手動公開 |

本番DBの運用・更新手順は今後のデプロイ工程で確認する。

## PRのCI発火条件

各検証CIは自身のワークフローと検証に関連するソース・データ・設定の差分があるPRでのみ実行します。Markdownのみの変更は対象外です。手動実行・GHCR公開前の再利用CIは変更パスにかかわらず実行できます。公開条件は変更しません。
