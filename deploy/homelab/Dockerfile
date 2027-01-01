ARG NODE_IMAGE
FROM ${NODE_IMAGE} AS build
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/index.html web/main.tsx web/Landing.tsx web/landing.css web/style.css web/tsconfig.json web/vite.config.mjs ./
COPY web/public ./public
COPY web/components ./components
COPY web/lib ./lib
RUN VITE_SESSION_AUTH=1 npm run build
RUN find dist -type d -exec chmod 0755 {} + && find dist -type f -exec chmod 0644 {} +

FROM ${NODE_IMAGE}
WORKDIR /app
COPY --from=build /src/dist /app/dist
COPY --chmod=0644 deploy/homelab/session-gateway.mjs /app/gateway.mjs
USER node
EXPOSE 8080
CMD ["node", "/app/gateway.mjs"]
