FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
COPY server ./server
COPY app ./app
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server/index.js"]
