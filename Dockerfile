# ==============================================================================
# MULTI-STAGE DOCKERFILE: OmniCam WebRTC (React Client + NestJS Signaling Server)
# ==============================================================================

# --- Stage 1: Build Frontend (React + Vite) ---
FROM node:20-alpine AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
# Vite xuất build ra ../server/frontend (tức /app/server/frontend)
RUN npm run build

# --- Stage 2: Build Backend (NestJS + TypeScript) ---
FROM node:20-alpine AS server-builder
WORKDIR /app
COPY package.json ./
COPY server/package*.json ./server/
WORKDIR /app/server
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build
# Chỉ giữ production dependencies để image nhẹ hơn
RUN npm prune --omit=dev

# --- Stage 3: Production Runtime ---
FROM node:20-alpine AS runner
WORKDIR /app/server
ENV NODE_ENV=production
ENV PORT=3001

COPY --from=server-builder /app/package.json /app/package.json
COPY --from=server-builder /app/server/package.json ./package.json
COPY --from=server-builder /app/server/node_modules ./node_modules
COPY --from=server-builder /app/server/dist ./dist
COPY --from=client-builder /app/server/frontend ./frontend

EXPOSE 3001
CMD ["node", "dist/main.js"]
