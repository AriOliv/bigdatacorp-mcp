# syntax=docker/dockerfile:1.7

FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

RUN npm prune --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

RUN addgroup -S bdc && adduser -S bdc -G bdc

COPY --from=builder --chown=bdc:bdc /app/node_modules ./node_modules
COPY --from=builder --chown=bdc:bdc /app/build ./build
COPY --chown=bdc:bdc package.json ./

USER bdc
EXPOSE 3000

# Default: HTTP server. For stdio mode: `docker run -i ... node build/index.js`
ENTRYPOINT ["node"]
CMD ["build/http-server.js"]
