FROM mcr.microsoft.com/playwright:v1.66.1-noble

WORKDIR /app

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
COPY public ./public

RUN npm run build && npm prune --omit=dev && mkdir -p /app/data/reports /app/data/screenshots && chmod -R 777 /app/data

ENV NODE_ENV=production
ENV PORT=7860
ENV SIGNOFF_DATA_DIR=/app/data

EXPOSE 7860

CMD ["node", "dist/server.js"]
