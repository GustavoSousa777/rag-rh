# syntax=docker/dockerfile:1
FROM node:24-alpine3.24 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM build AS tools
ENV NODE_ENV=development
CMD ["npm", "run", "ingest"]

FROM alpine:3.24 AS runner
RUN apk upgrade --no-cache \
  && apk add --no-cache ca-certificates libstdc++ \
  && addgroup -S app \
  && adduser -S app -G app
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=15s CMD wget -qO- http://127.0.0.1:3000/api/ready || exit 1
CMD ["node", "server.js"]
