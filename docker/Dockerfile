# syntax=docker/dockerfile:1
# The canonical Data Mining Dwarves image. Build from the repo root:
#   docker build -f docker/Dockerfile -t data-mining-dwarves .
# Run and configure it: docker/README.md.

# --- build: every dependency, then typecheck and build the client into apps/client/dist ---
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci --ignore-scripts
# Named paths, not COPY . .: a builder that misses Dockerfile.dockerignore (the legacy one) would
# otherwise copy the host's node_modules over the ones just installed.
COPY tsconfig.base.json ./
COPY scripts scripts
COPY config/.env config/
COPY config/presets config/presets
COPY config/devices config/devices
COPY config/themes config/themes
COPY config/procedural.yaml config/
COPY packages/shared/tsconfig.json packages/shared/tsconfig.test.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY apps/server/tsconfig.json apps/server/
COPY apps/server/src apps/server/src
COPY apps/client/index.html apps/client/tsconfig.json apps/client/vite.config.ts apps/client/
COPY apps/client/public apps/client/public
COPY apps/client/src apps/client/src
RUN npm run build

# --- runtime: production dependencies, the built client and the server's TypeScript source ---
FROM node:24-alpine
RUN apk add --no-cache tini
WORKDIR /app

# Keep the npm workspace layout: node runs the server's .ts directly (type stripping), which it
# refuses to do under node_modules, so @dmd/shared must stay a workspace link to packages/shared.
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --ignore-scripts --workspace=@dmd/server --include-workspace-root \
  && npm cache clean --force

COPY packages/shared/src packages/shared/src
COPY apps/server/src apps/server/src
COPY --from=build /app/apps/client/dist apps/client/dist
# The template the entrypoint copies to /config/.env on first start.
COPY config/.env config/.env
# The stock config files (Device ladders); an Install adds or replaces files in /config/devices.
COPY config/devices config/devices
COPY config/themes config/themes
COPY config/procedural.yaml config/
COPY docker/entrypoint.sh docker/healthcheck.sh docker/env-files.sh docker/

# The image's defaults, lowest priority of every env file.
RUN printf 'NODE_ENV=production\nPORT=8787\nCONFIG_DIR=/config\n' > /app/.env \
  && mkdir /config && chown node:node /config

USER node
VOLUME /config
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 CMD ["/app/docker/healthcheck.sh"]
ENTRYPOINT ["/sbin/tini", "--", "/app/docker/entrypoint.sh"]
