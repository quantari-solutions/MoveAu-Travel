# Single image for the API (with embedded worker) and the built web app.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
COPY services ./services
COPY apps ./apps
COPY database ./database
COPY tsconfig.base.json tsconfig.json ./
RUN npm ci && npm run build -w @moveau/web

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
COPY --from=build /app /app
USER node
EXPOSE 8787
CMD ["npx", "tsx", "services/api/src/main.ts"]
