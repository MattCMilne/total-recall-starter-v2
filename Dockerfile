# Your app. Built in two steps so the finished image stays small.
FROM node:22-slim AS build
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && rm -rf node_modules/onnxruntime-web/dist/*.map node_modules/onnxruntime-node/bin/napi-v3/darwin node_modules/onnxruntime-node/bin/napi-v3/win32 \
 && find node_modules/onnxruntime-web/dist -type f ! -name '*.mjs' ! -name '*.js' ! -name '*.cjs' -delete
COPY scripts/get-model.js scripts/
RUN node scripts/get-model.js

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/models models
COPY --chown=node:node package.json ./
COPY --chown=node:node server server
COPY --chown=node:node public public
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
