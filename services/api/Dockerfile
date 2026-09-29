FROM node:20-bookworm-slim AS build

WORKDIR /app
COPY package.json tsconfig.json ./
COPY services ./services
COPY packages ./packages
COPY tests ./tests

RUN npm install
RUN npm run build

FROM node:20-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/dist ./dist

USER node

CMD ["node", "dist/services/api/src/server.js"]
