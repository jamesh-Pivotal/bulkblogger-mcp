FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV MCP_PORT=3000
EXPOSE 3000

CMD ["npm", "run", "mcp:serve"]
