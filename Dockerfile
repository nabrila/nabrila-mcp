# Image for MCP directories such as Glama, which build it to start the server and list its
# tools. The server speaks MCP over stdio and needs no environment variables or secrets. The build
# leaves it in one file with its libraries inside, so the image carries no node_modules.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
USER node
ENTRYPOINT ["node", "dist/index.js"]
