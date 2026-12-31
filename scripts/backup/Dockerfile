# The backup container of docker-compose.backup.yml: PostgreSQL's own programs (the restore drill
# starts a database), WAL-G, and the small program that decides when to do what. Build from the
# repository root: `docker build -f scripts/backup/Dockerfile -t mondapac-backup .`

# WAL-G v3.0.11 has no ready file for Alpine, so it is built here. Its module path has no /v3, so Go
# knows the tag only by the name below (commit 7e15f50dcb87). Go's public checksum database vouches for
# the source, and the source's go.sum for everything it uses. To change the version: `git ls-remote
# https://github.com/wal-g/wal-g <tag>`, then https://proxy.golang.org/github.com/wal-g/wal-g/@v/<commit>.info
FROM --platform=$BUILDPLATFORM mirror.gcr.io/library/golang:1.27-alpine AS wal-g
ARG TARGETOS TARGETARCH
ENV WALG=github.com/wal-g/wal-g@v1.1.3-rc-with-build.0.20261202120056-7e15f50dcb87
WORKDIR /build
RUN go mod download "$WALG" && cp -r "$(go env GOMODCACHE)/$WALG/." . && chmod -R u+w .
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags '-s -w' -o /wal-g ./main/pg

FROM mirror.gcr.io/library/node:24-alpine AS node

# The same image as `postgres` in docker-compose.prod.yml: a data folder opens only with its own major version.
FROM mirror.gcr.io/library/postgres:17-alpine
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /usr/lib/
COPY --from=wal-g /wal-g /usr/local/bin/wal-g
COPY scripts/backup/*.mjs /backup/
RUN printf '#!/bin/sh\nexec node /backup/backup.mjs "$@"\n' > /usr/local/bin/backup && chmod 755 /usr/local/bin/backup \
  && install -d -o postgres -g postgres -m 700 /state
USER postgres
WORKDIR /state
ENTRYPOINT ["backup"]
CMD ["run"]
