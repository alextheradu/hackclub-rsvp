FROM node:26.12.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:26.12.1-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The image is built once per architecture and the replicas run on different
# nodes, so every build of the same source must produce the same Server Action
# IDs. Two things decide them:
# - NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: a fixed key passed as a build arg.
#   Without it Next makes a random key per build and form posts that land on the
#   other replica fail with "Failed to find Server Action".
# - NEXT_DEPLOYMENT_ID: a hash of the source, so it is the same on every arch
#   but changes between deploys (letting tabs left open across a deploy hard
#   reload instead of failing).
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
RUN test -n "$NEXT_SERVER_ACTIONS_ENCRYPTION_KEY" \
      || { echo "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY build arg is required" >&2; exit 1; } \
    && NEXT_DEPLOYMENT_ID=$(find . -path ./node_modules -prune -o -type f -print0 \
         | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16) \
       npm run build

FROM node:26.12.1-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup -S -g 1001 nodejs && adduser -S -u 1001 -G nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/migrations ./migrations
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts

USER nextjs
EXPOSE 3000
CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
