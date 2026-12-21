FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production \
    YARN_CACHE_FOLDER=/tmp/yarn-cache

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --production=true --network-timeout 600000 \
    && yarn cache clean \
    && rm -rf /tmp/yarn-cache

COPY . .

RUN mkdir -p /app/uploads /app/mail

COPY docker-entrypoint.sh /usr/local/bin/staflow-api-entrypoint
RUN chmod +x /usr/local/bin/staflow-api-entrypoint

EXPOSE 3010

ENTRYPOINT ["/usr/local/bin/staflow-api-entrypoint"]
CMD ["node", "src/index.js"]
