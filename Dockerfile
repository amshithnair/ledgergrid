FROM golang:1.26.12-bookworm@sha256:d82c8c8dab5c865232fec0667bc1d1e7796800739ec1cac0c9ba88dd744adeb0 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download && go mod verify
FROM build AS proof
COPY . .
FROM build AS compile
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -p 2 -tags nomsgpack -buildvcs=false -trimpath -ldflags="-s -w" -o /lg ./cmd/ledgergrid
FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=compile /lg /lg
COPY migrations /migrations
USER 65532:65532
ENTRYPOINT ["/lg"]
