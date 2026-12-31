FROM node:22-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --include=dev

COPY tsconfig.json tsconfig.ui.json vite.config.ts ./
COPY scripts/ ./scripts/
COPY server/ ./server/
COPY ui/ ./ui/

RUN npm run build

ENV PORT=3000
# Inside a container the server must listen beyond itself to be reached. Over HTTP
# it then refuses to start without MCP_AUTH_TOKEN or OAuth.
ENV HOST=0.0.0.0

EXPOSE 3000

CMD ["node", "dist/server/index.js"]
