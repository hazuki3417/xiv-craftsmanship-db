#!/bin/bash
set -e

INIT_DIR="/docker-entrypoint-initdb.d/initialize"

SQL_FILES=(
  "$INIT_DIR/initialize.sql"
  "$INIT_DIR/schema.sql"
  "$INIT_DIR/seeder/items.sql"
  "$INIT_DIR/seeder/recipes.sql"
  "$INIT_DIR/seeder/item_tree.sql"
  "$INIT_DIR/finalize.sql"
)

# 各SQLファイルを順番に実行
for sql_file in "${SQL_FILES[@]}"
do
  echo "Executing $sql_file..."
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "$sql_file"
done

touch "$PGDATA/.seed-complete"
echo "Database initialization completed."
