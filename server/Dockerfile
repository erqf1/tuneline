# Tuneline-Bot ohne PC (CasaOS/Docker). Bauen aus dem Repo-Hauptordner:
#   docker build -f server/Dockerfile -t tuneline-bot .
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY tools/bot-entry.js ./tools/
COPY src/spotify.js src/extras.js src/ytsearch.js ./src/
COPY server/index.js ./server/
ENV NODE_ENV=production DATA_DIR=/data MUSIC_DIR=/music PORT=8484
VOLUME ["/data"]
EXPOSE 8484
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:8484/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
