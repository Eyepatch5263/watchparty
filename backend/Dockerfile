FROM golang:1.25-alpine AS builder
WORKDIR /app
ARG GOPROXY=https://proxy.golang.org,direct
ENV GOPROXY=${GOPROXY}

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /watchparty-server ./cmd/server

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /
COPY --from=builder /watchparty-server /watchparty-server
COPY --from=builder /app/migrations /migrations

ENV PORT=8080
ENV WATCHPARTY_MIGRATIONS_DIR=/migrations
EXPOSE 8080

ENTRYPOINT ["/watchparty-server"]
