# Production image: builds NEXORA AI and starts it with scripts/docker-start.sh.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build \
 && cp -r public .next/standalone/ \
 && mkdir -p .next/standalone/.next && cp -r .next/static .next/standalone/.next/

# Hosting platforms put one proxy in front of the app; it sets X-Forwarded-For.
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 TRUSTED_PROXY_HOPS=1
EXPOSE 3000
CMD ["sh", "scripts/docker-start.sh"]
