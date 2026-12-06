# ──────────────────────────────────────────────────────────────────────────────
# Backend Dockerfile — multi-stage: dev (hot-reload) + prod
# ──────────────────────────────────────────────────────────────────────────────

# ── Base ──────────────────────────────────────────────────────────────────────
FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# ── Development (hot-reload via nodemon) ─────────────────────────────────────
FROM node:20-alpine AS dev
WORKDIR /app
COPY package*.json ./
# Install all deps including devDependencies
RUN npm ci
# Copy prisma schema and generate client
COPY prisma ./prisma
RUN npx prisma generate
COPY . .
EXPOSE 5000
CMD ["npm", "run", "dev"]

# ── Production ────────────────────────────────────────────────────────────────
FROM base AS prod
COPY prisma ./prisma
RUN npx prisma generate
COPY . .
EXPOSE 5000
CMD ["node", "src/index.js"]
