FROM node:22-alpine AS base

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate && npm run build

# Only to bring the database up to date before a deployment: see migrate.sh
FROM base AS tools
WORKDIR /tools
COPY package-lock.json ./lock.json
RUN npm init -y >/dev/null && npm install --no-audit --no-fund $(node -p "const p=require('./lock.json').packages; ['prisma','dotenv'].filter(n=>p['node_modules/'+n]).map(n=>n+'@'+p['node_modules/'+n].version).join(' ')")
COPY prisma ./prisma
COPY prisma.config.ts ./

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=tools /tools /tools
COPY --from=builder /app/start.sh /app/migrate.sh ./

# Not as root, so that a hole in the site is not one in the whole container
USER node

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
CMD ["sh", "start.sh"]
