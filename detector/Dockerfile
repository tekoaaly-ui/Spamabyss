FROM node:20-alpine
WORKDIR /app
COPY detector/package*.json ./
RUN npm install --omit=dev
COPY detector/ ./
COPY public/ /public/
COPY config/ /app/config/
EXPOSE 3000
CMD ["node", "server.js"]
