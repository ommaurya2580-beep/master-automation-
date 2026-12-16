FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN npm run compile
EXPOSE 8006
CMD ["npm", "start"]
