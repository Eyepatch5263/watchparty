package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"watchparty/backend/internal/rooms"
	ws "watchparty/backend/internal/websocket"
)

var youtubeIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)

type Handler struct {
	manager *rooms.Manager
	hub     *ws.Hub
	mux     *http.ServeMux
	limitMu sync.Mutex
	limits  map[string]window
}

type window struct {
	start time.Time
	count int
}

type apiError struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func NewHandler(manager *rooms.Manager, hub *ws.Hub) http.Handler {
	h := &Handler{manager: manager, hub: hub, mux: http.NewServeMux(), limits: make(map[string]window)}
	h.mux.HandleFunc("GET /healthz", h.health)
	h.mux.HandleFunc("POST /v1/rooms", h.create)
	h.mux.HandleFunc("GET /v1/rooms/{code}", h.getRoom)
	h.mux.HandleFunc("POST /v1/rooms/{code}/join", h.join)
	h.mux.HandleFunc("POST /v1/rooms/{code}/claim", h.claim)
	h.mux.HandleFunc("POST /v1/rooms/{code}/ticket", h.ticket)
	h.mux.Handle("GET /ws", hub.Handler())
	return h.middleware(h.mux)
}

func (h *Handler) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			if !ws.AllowedOrigin(origin) {
				writeError(w, http.StatusForbidden, "origin_denied", "This site is not allowed to use the room service.")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.Header().Set("Access-Control-Max-Age", "600")
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.Method == http.MethodOptions {
			if origin == "" {
				http.Error(w, "origin required", http.StatusForbidden)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h *Handler) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "protocolVersion": rooms.ProtocolVersion, "time": time.Now().UnixMilli()})
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	if !h.allow(r, "create", 8, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many rooms were created from this address. Try again shortly.")
		return
	}
	var input rooms.CreateInput
	if err := decode(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Room details were not valid JSON.")
		return
	}
	if !validIdentity(input.Source, input.ContentID) {
		writeError(w, http.StatusBadRequest, "invalid_video", "Use a supported YouTube video ID or a valid HTML5 page URL.")
		return
	}
	if input.Duration < 0 || math.IsNaN(input.Duration) || math.IsInf(input.Duration, 0) {
		writeError(w, http.StatusBadRequest, "invalid_duration", "Video duration must be a valid non-negative number.")
		return
	}
	result, err := h.manager.Create(input)
	if err != nil {
		writeError(w, http.StatusBadRequest, "room_create_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, result)
}

func (h *Handler) getRoom(w http.ResponseWriter, r *http.Request) {
	view, err := h.manager.Snapshot(r.PathValue("code"))
	if err != nil {
		writeError(w, http.StatusNotFound, "room_not_found", "This room does not exist or has expired.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"room": view})
}

func (h *Handler) join(w http.ResponseWriter, r *http.Request) {
	if !h.allow(r, "join", 20, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many join attempts. Try again shortly.")
		return
	}
	var input rooms.JoinInput
	if err := decode(r, &input); err != nil || !validIdentity(input.Source, input.ContentID) {
		writeError(w, http.StatusBadRequest, "invalid_request", "The video identity or join details were not valid.")
		return
	}
	result, err := h.manager.Join(r.PathValue("code"), input)
	if err != nil {
		h.writeRoomError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *Handler) claim(w http.ResponseWriter, r *http.Request) {
	if !h.allow(r, "claim", 10, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many host claims. Try again shortly.")
		return
	}
	var input rooms.ClaimInput
	if err := decode(r, &input); err != nil || !validIdentity(input.Source, input.ContentID) {
		writeError(w, http.StatusBadRequest, "invalid_request", "The host claim or video identity was not valid.")
		return
	}
	result, err := h.manager.Claim(r.PathValue("code"), input)
	if err != nil {
		h.writeRoomError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *Handler) ticket(w http.ResponseWriter, r *http.Request) {
	if !h.allow(r, "ticket", 40, time.Minute) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many reconnect attempts. Try again shortly.")
		return
	}
	var input struct {
		ResumeToken string `json:"resumeToken"`
	}
	if err := decode(r, &input); err != nil || len(input.ResumeToken) < 20 {
		writeError(w, http.StatusUnauthorized, "invalid_resume", "Room recovery credentials were not valid.")
		return
	}
	ticket, err := h.manager.IssueTicket(r.PathValue("code"), input.ResumeToken)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "invalid_resume", "Room recovery credentials were not valid.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"ticket": ticket})
}

func (h *Handler) writeRoomError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, rooms.ErrNotFound):
		writeError(w, http.StatusNotFound, "room_not_found", "This room does not exist or has expired.")
	case errors.Is(err, rooms.ErrContentMismatch):
		writeError(w, http.StatusConflict, "content_mismatch", "This room is for a different video. Open the exact shared video before joining.")
	case errors.Is(err, rooms.ErrInvalidClaim):
		writeError(w, http.StatusUnauthorized, "invalid_claim", "The host setup code has expired or was already used.")
	default:
		writeError(w, http.StatusBadRequest, "request_rejected", err.Error())
	}
}

func (h *Handler) allow(r *http.Request, route string, max int, period time.Duration) bool {
	ip := ws.ClientIP(r)
	if ip == "" {
		ip = "unknown"
	}
	key := route + "/" + ip
	now := time.Now()
	h.limitMu.Lock()
	defer h.limitMu.Unlock()
	for k, v := range h.limits {
		if now.Sub(v.start) > 5*time.Minute {
			delete(h.limits, k)
		}
	}
	v := h.limits[key]
	if now.Sub(v.start) > period {
		v = window{start: now}
	}
	v.count++
	h.limits[key] = v
	return v.count <= max
}

func decode(r *http.Request, dest any) error {
	r.Body = http.MaxBytesReader(nil, r.Body, 16<<10)
	defer r.Body.Close()
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dest); err != nil {
		return err
	}
	var trailing any
	if err := dec.Decode(&trailing); err != io.EOF {
		return fmt.Errorf("body must contain one JSON object")
	}
	return nil
}

func validIdentity(source, contentID string) bool {
	if source == "youtube" {
		return youtubeIDPattern.MatchString(contentID)
	}
	if source != "html5" || len(contentID) > 512 {
		return false
	}
	u, err := url.Parse(contentID)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == ""
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func writeError(w http.ResponseWriter, status int, code, message string) {
	var payload apiError
	payload.Error.Code = code
	payload.Error.Message = strings.TrimSpace(message)
	writeJSON(w, status, payload)
}
