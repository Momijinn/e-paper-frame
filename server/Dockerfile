FROM node:24-bookworm-slim

ARG TARGETARCH
ARG SUPERCRONIC_VERSION=v0.2.33

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tzdata fonts-liberation fonts-dseg fontconfig \
  && rm -rf /var/lib/apt/lists/*

ADD https://github.com/aptible/supercronic/releases/download/${SUPERCRONIC_VERSION}/supercronic-linux-${TARGETARCH} /usr/local/bin/supercronic
RUN chmod +x /usr/local/bin/supercronic

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY scripts ./scripts
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENV NODE_ENV=production \
  PORT=4321 \
  TZ=Asia/Tokyo \
  PHOTO_DIR=/photos

EXPOSE 4321

ENTRYPOINT ["docker-entrypoint.sh"]
