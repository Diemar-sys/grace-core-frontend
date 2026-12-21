# Build multi-stage del frontend React de Panaderías Grace.
# Stage 1: compila el bundle Vite. Stage 2: nginx sirve dist + proxy al backend ERPNext.

# ── Stage 1: build ──────────────────────────────────────────────────────────
# node 22 LTS: pnpm 11 (el del packageManager) truena en node 20
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
# corepack lee el campo packageManager de package.json — no clavar la versión
# aquí o divergen (ya pasó: pnpm@10 clavado vs packageManager 11).
RUN corepack enable

# Cache de deps: solo manifiestos primero. pnpm-workspace.yaml VA: ahí viven
# los overrides (axios, socket.io) que el lockfile ya tiene resueltos — sin él
# --frozen-lockfile no cuadra y el build truena.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Resto del código (.env con VITE_* se hornea en el bundle)
COPY . .
RUN pnpm build

# ── Stage 2: serve ──────────────────────────────────────────────────────────
FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
