FROM golang:1.26.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
FROM build AS compile
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -p 2 -tags nomsgpack -trimpath -o /lg ./cmd/ledgergrid
FROM scratch
COPY --from=compile /lg /lg
COPY migrations /migrations
USER 65532:65532
ENTRYPOINT ["/lg"]


