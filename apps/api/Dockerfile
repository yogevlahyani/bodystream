# Build from the repo root: docker build -f apps/api/Dockerfile .
FROM node:24-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api
RUN pnpm install --frozen-lockfile --filter "@bodystream/api..."
RUN pnpm --filter "@bodystream/api..." build
RUN pnpm --filter @bodystream/api deploy --prod --legacy /app

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/drizzle drizzle
COPY --from=build /app/dist dist
COPY --from=build /app/public public
USER node
CMD ["node", "dist/main.js"]
