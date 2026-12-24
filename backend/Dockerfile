FROM node:20-alpine

# Prisma motoru OpenSSL ister
RUN apk add --no-cache openssl

WORKDIR /app

# prisma aracı da kurulur: sürüm package-lock'tan gelir ve kapta "npx prisma db push" çalışır
COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY . .

EXPOSE 5000

ENV PORT=5000
ENV NODE_ENV=production
CMD ["node", "server.js"]
