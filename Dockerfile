FROM node:22-slim AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
RUN pnpm install --frozen-lockfile

FROM deps AS runtime
COPY packages/shared packages/shared
COPY packages/server packages/server
ENV NODE_ENV=production
EXPOSE 8080
CMD ["pnpm", "start"]
