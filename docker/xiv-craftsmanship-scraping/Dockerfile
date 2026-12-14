FROM node:26.15.0-slim AS builder

WORKDIR /app

COPY ./app/package.json ./
COPY ./app/package-lock.json ./

COPY ./app/tsconfig.json ./
COPY ./app/src ./src

RUN npm run build:ci


# NOTE: docker imageのバージョンを固定
#       バージョンが変わるとブラウザのバージョンも代わりexecutablePathもかわるので注意
FROM ghcr.io/puppeteer/puppeteer:26.1.0

WORKDIR /app

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules

CMD ["node"]
