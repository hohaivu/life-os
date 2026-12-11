# Life OS Multi-Stage Dockerfile (PostgreSQL + TanStack Start + Nitro + Bun)

FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1 AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
ARG DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/life_os
ENV DATABASE_URL=$DATABASE_URL
RUN bunx prisma generate && bun run build

# Shared runtime layer for web and Phase 2 worker targets
FROM oven/bun:1 AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules ./node_modules

FROM runtime AS web
COPY --from=builder /app/.output ./.output

ENV PORT=3000
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["sh", "-c", "bunx prisma migrate deploy && bun run start"]
