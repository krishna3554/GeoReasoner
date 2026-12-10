FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
RUN mkdir -p uploads/incidents uploads/damage-analysis && chown -R node:node /app
USER node
EXPOSE 5000
CMD ["node", "src/server.js"]
