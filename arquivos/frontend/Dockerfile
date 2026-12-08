FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY index.html vite.config.js ./
COPY src src
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine

ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    INVENTARIO_URL=http://inventario:8081 \
    VENDAS_URL=http://vendas:8082 \
    REPOSICAO_URL=http://reposicao:8083

COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
