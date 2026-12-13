package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"watchparty/backend/internal/api"
	"watchparty/backend/internal/rooms"
	"watchparty/backend/internal/storage"
	ws "watchparty/backend/internal/websocket"
)

func main() {
	store, err := storage.OpenFromEnv()
	if err != nil {
		slog.Error("storage initialization failed", "error", err)
		os.Exit(1)
	}
	manager, err := rooms.NewManager(store)
	if err != nil {
		_ = store.Close()
		slog.Error("room recovery failed", "error", err)
		os.Exit(1)
	}
	hub := ws.NewHub(manager)
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	hub.StartSnapshots(ctx, 10*time.Second)
	addr := os.Getenv("WATCHPARTY_ADDR")
	if addr == "" {
		port := os.Getenv("PORT")
		if port == "" {
			port = "8080"
		}
		if _, err := strconv.Atoi(port); err != nil {
			slog.Error("invalid PORT")
			os.Exit(1)
		}
		addr = "0.0.0.0:" + port
	}
	server := &http.Server{Addr: addr, Handler: api.NewHandler(manager, hub), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 16 << 10}
	go func() {
		<-ctx.Done()
		shutdownCtx, stop := context.WithTimeout(context.Background(), 8*time.Second)
		defer stop()
		_ = server.Shutdown(shutdownCtx)
	}()
	slog.Info("Watch Party API listening", "address", addr, "persistent", os.Getenv("DATABASE_URL") != "")
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		slog.Error("http server stopped", "error", err)
		os.Exit(1)
	}
	if err := manager.Close(); err != nil {
		slog.Error("close store failed", "error", err)
	}
}
