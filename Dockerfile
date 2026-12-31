FROM golang:1.26.5-bookworm@sha256:53eeac89074db483fdf0ab3be1df32bf6e47562263d2d0d6baa7f26acb4957dd AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download && go mod verify
FROM build AS compile
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -p 2 -tags nomsgpack -buildvcs=false -trimpath -ldflags="-s -w" -o /lg ./cmd/ledgergrid
FROM scratch
COPY --from=compile /lg /lg
COPY migrations /migrations
USER 65532:65532
ENTRYPOINT ["/lg"]
