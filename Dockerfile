FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=8099 \
    BASE_PATH=/clasa1 \
    DB_PATH=/app/data/clasa1.db \
    CONFIG_PATH=/app/config/config.json \
    TZ=Europe/Bucharest

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY views ./views
COPY public ./public

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8099
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8099)+(process.env.BASE_PATH||'')+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
