# deps and builder run on the build machine's own CPU ($BUILDPLATFORM) even in
# a multi-arch build. The standalone output is plain JavaScript (sharp is
# removed below), so one native build serves both amd64 and arm64 and nothing
# runs under emulation except the tiny runner setup.
FROM --platform=$BUILDPLATFORM node:26.15.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit --no-fund

FROM --platform=$BUILDPLATFORM node:26.15.1-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The image is built for several architectures and the replicas run on
# different nodes, so every build of the same source must produce the same
# Server Action IDs. Two things decide them:
# - NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: a fixed key passed as a build arg.
#   Without it Next makes a random key per build and form posts that land on the
#   other replica fail with "Failed to find Server Action".
# - NEXT_DEPLOYMENT_ID: a hash of the source (not .next, where the build cache
#   lives), so it changes between deploys, letting tabs left open across a
#   deploy hard reload instead of failing.
# The cache mount keeps Turbopack's build cache between deploys.
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
RUN --mount=type=cache,target=/app/.next/cache \
    test -n "$NEXT_SERVER_ACTIONS_ENCRYPTION_KEY" \
      || { echo "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY build arg is required" >&2; exit 1; } \
    && NEXT_DEPLOYMENT_ID=$(find . \( -path ./node_modules -o -path ./.next \) -prune -o -type f -print0 \
         | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16) \
       npm run build \
    # sharp is the only native binary Next traces, and it was built for this
    # machine's CPU. Images are unoptimized (next.config.ts), so it's never loaded.
    && rm -rf .next/standalone/node_modules/sharp .next/standalone/node_modules/@img \
    && ! find .next/standalone -name "*.node" | grep -q .

FROM node:26.15.1-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Patch OS packages past the base image's snapshot, and drop npm: the server
# runs on plain node, and npm's bundled deps (tar, glob, undici...) are most of
# what the image scanner flags.
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    && addgroup -S -g 1001 nodejs && adduser -S -u 1001 -G nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/migrations ./migrations
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts

USER nextjs
EXPOSE 3000
CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
