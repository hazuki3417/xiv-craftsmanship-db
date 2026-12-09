FROM postgres:16-alpine

COPY ./data/ /docker-entrypoint-initdb.d/

HEALTHCHECK --interval=5s --timeout=5s --start-period=300s --retries=60 \
  CMD test -f "$PGDATA/.seed-complete" && pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" || exit 1
