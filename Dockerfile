FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
WORKDIR /app

# Prisma config resolves DATABASE_URL when loaded; a placeholder is enough for generate/build.
ENV DATABASE_URL="mysql://build:build@localhost:3306/email_service"

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm prisma generate

FROM base AS web
RUN pnpm build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "start"]

FROM base AS worker
ENV NODE_ENV=production
CMD ["pnpm", "worker:start"]
