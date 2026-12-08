FROM node:24-alpine

WORKDIR /app
COPY package*.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run compile && npm prune --omit=dev

EXPOSE 8000
CMD ["node", "dist/server.js"]
