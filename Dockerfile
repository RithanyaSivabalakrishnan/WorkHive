# The app: API and web pages in one image. MySQL runs separately (see docker-compose.yml).
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app/backend

# Packages first: Docker reuses this step until package.json or the lock file changes
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

COPY backend ./
COPY frontend ../frontend

# Don't run as root
USER node
EXPOSE 3000
CMD ["node", "server.js"]
