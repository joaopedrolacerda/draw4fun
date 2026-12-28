# syntax=docker/dockerfile:1
#
# Imagem de produção do draw4fun (usada pelo Railway).
#   1. wasm: compila o núcleo em Rust para WebAssembly.
#   2. web:  gera o site com o Vite.
#   3. final: o Caddy serve o site na porta $PORT; o Node cuida do login com Google.

# --- 1. Núcleo em WASM -------------------------------------------------------
FROM rust:1.99-slim AS wasm
# Versões fixas: o wasm-bindgen-cli precisa ser igual ao do Cargo.lock.
ARG WASM_PACK_VERSION=0.15.1
ARG WASM_BINDGEN_VERSION=0.2.130
RUN rustup target add wasm32-unknown-unknown \
 && cargo install --locked wasm-pack --version "${WASM_PACK_VERSION}" \
 && cargo install --locked wasm-bindgen-cli --version "${WASM_BINDGEN_VERSION}"
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY core core
COPY core-wasm core-wasm
COPY scripts scripts
RUN mkdir -p web/src/lib/core && bash scripts/build-wasm.sh

# --- 2. Site -------------------------------------------------------------------
FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./
COPY fixtures /app/fixtures
COPY --from=wasm /app/web/src/lib/core/pkg ./src/lib/core/pkg
# ID do cliente OAuth do Google (não é segredo). No Railway, crie a variável de mesmo nome
# no serviço: ela chega aqui como argumento de build. Sem ela, o site sai sem o Drive.
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}
# Chama o Vite direto: o WASM já veio pronto do estágio anterior (o `npm run build`
# tentaria gerar de novo, e aqui não há Rust).
RUN npx vite build

# MCP remoto: um arquivo só, com o núcleo e a fonte dentro (lê o código do site em ../web).
WORKDIR /app/mcp
COPY mcp/package.json mcp/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY mcp ./
RUN npx vite build --mode http

# --- 3. Servidor: Caddy (site) e Node (login com Google) -------------------------
FROM caddy:2.8-alpine AS caddy

FROM node:22-alpine
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
COPY web/server /app/server
RUN rm -f /app/server/*.test.ts && echo '{"type":"module"}' > /app/package.json
COPY --from=web /app/mcp/dist/draw4fun-mcp-http.js /app/mcp/
COPY --from=web /app/web/dist /srv
# O login precisa, em tempo de execução, de VITE_GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET
# (variáveis do serviço no Railway). O segredo nunca entra na imagem.
# O Railway informa a porta em $PORT; fora dele, 8080.
ENV PORT=8080
EXPOSE 8080
CMD ["node", "/app/server/main.ts"]
