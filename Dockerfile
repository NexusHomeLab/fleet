# Only fleet itself. The program of a runner, such as Claude Code, is added on top: see compose.yaml.
# Its packages are plain JavaScript, the same for every processor, so they're installed once on the builder's own.
FROM --platform=$BUILDPLATFORM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS install
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts && mkdir -p /data/home

# Without RUN: a release is built for ARM on a computer that can't run ARM programs.
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
LABEL org.opencontainers.image.source=https://github.com/NexusHomeLab/fleet
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY page ./page
COPY --from=install /app/node_modules ./node_modules
COPY --from=install --chown=node:node /data /data
# A runner's program keeps its copy of the conversations in the home folder, so that has to stay too.
ENV HOME=/data/home FLEET_DATA=/data/conversations FLEET_HOST=0.0.0.0
USER node
VOLUME /data
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s \
	CMD ["node", "-e", "fetch('http://127.0.0.1:4100/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/cli.ts", "serve", "/agents"]
