# Container für den Betrieb neben n8n (z. B. in Portainer).
FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache tzdata
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY knowledge ./knowledge
COPY eval/testset.json ./eval/testset.json
ENV HOST=0.0.0.0 \
    PORT=3080 \
    DATA_DIR=/app/data \
    INBOX_DIR=/app/mail-eingang \
    NODE_ENV=production \
    TZ=Europe/Berlin
RUN mkdir -p /app/data /app/mail-eingang && chown -R node:node /app/data /app/mail-eingang
USER node
VOLUME ["/app/data"]
EXPOSE 3080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
