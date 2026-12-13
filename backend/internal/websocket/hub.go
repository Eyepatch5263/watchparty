package websocket

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"watchparty/backend/internal/rooms"
)

const maxFrameBytes = 64 << 10

var reactionAllowlist = map[string]bool{"❤️": true, "😂": true, "👏": true, "🔥": true, "😮": true, "🎉": true, "💯": true, "🍿": true}

type Hub struct {
	manager  *rooms.Manager
	mu       sync.RWMutex
	clients  map[string]map[*client]struct{}
	upgrader websocket.Upgrader
}

type client struct {
	hub      *Hub
	conn     *websocket.Conn
	roomCode string
	memberID string
	send     chan []byte
	done     chan struct{}
	stopOnce sync.Once
	seenMu   sync.Mutex
	seen     map[string]int64
	rateMu   sync.Mutex
	rates    map[string]rateWindow
}

type rateWindow struct {
	started time.Time
	count   int
}

type RoomEvent struct {
	Room   any    `json:"room"`
	Reason string `json:"reason,omitempty"`
}

func NewHub(manager *rooms.Manager) *Hub {
	h := &Hub{manager: manager, clients: make(map[string]map[*client]struct{})}
	h.upgrader = websocket.Upgrader{ReadBufferSize: 4096, WriteBufferSize: 4096, CheckOrigin: func(r *http.Request) bool { return AllowedOrigin(r.Header.Get("Origin")) }}
	return h
}

func (h *Hub) Handler() http.Handler { return http.HandlerFunc(h.serve) }

func (h *Hub) serve(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !AllowedOrigin(r.Header.Get("Origin")) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	ticket := r.URL.Query().Get("ticket")
	if ticket == "" || len(ticket) > 256 {
		http.Error(w, "a short-lived room ticket is required", http.StatusUnauthorized)
		return
	}
	identity, err := h.manager.ConsumeTicket(ticket)
	if err != nil {
		http.Error(w, "ticket is invalid or already used", http.StatusUnauthorized)
		return
	}
	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	c := &client{hub: h, conn: conn, roomCode: identity.RoomCode, memberID: identity.MemberID, send: make(chan []byte, 64), done: make(chan struct{}), seen: make(map[string]int64), rates: make(map[string]rateWindow)}
	if err := h.register(c); err != nil {
		c.stop()
		return
	}
	room, err := h.manager.SetPresence(c.roomCode, c.memberID, true)
	if err != nil {
		h.unregister(c, false)
		c.stop()
		return
	}
	var member any
	for _, m := range room.Members {
		if m.ID == c.memberID {
			member = m
			break
		}
	}
	_ = c.enqueueEvent("connection.ready", newEventID(), map[string]any{"member": member, "room": room})
	_ = c.enqueueEvent("room.state", newEventID(), map[string]any{"room": room, "reason": "join"})
	h.broadcast(c.roomCode, "room.member_joined", map[string]any{"member": member})
	go c.writePump()
	c.readPump()
}

func (h *Hub) register(c *client) error {
	room, err := h.manager.Snapshot(c.roomCode)
	if err != nil {
		return err
	}
	found := false
	for _, member := range room.Members {
		if member.ID == c.memberID {
			found = true
			break
		}
	}
	if !found {
		return rooms.ErrNotFound
	}
	var old []*client
	h.mu.Lock()
	if h.clients[c.roomCode] == nil {
		h.clients[c.roomCode] = make(map[*client]struct{})
	}
	for existing := range h.clients[c.roomCode] {
		if existing.memberID == c.memberID {
			delete(h.clients[c.roomCode], existing)
			old = append(old, existing)
		}
	}
	h.clients[c.roomCode][c] = struct{}{}
	h.mu.Unlock()
	for _, existing := range old {
		existing.stop()
	}
	return nil
}

func (h *Hub) unregister(c *client, markOffline bool) {
	h.mu.Lock()
	members := h.clients[c.roomCode]
	_, wasCurrent := members[c]
	delete(members, c)
	if len(members) == 0 {
		delete(h.clients, c.roomCode)
	}
	h.mu.Unlock()
	if wasCurrent && markOffline {
		if view, err := h.manager.SetPresence(c.roomCode, c.memberID, false); err == nil {
			h.broadcast(c.roomCode, "room.state", map[string]any{"room": view, "reason": "presence"})
			h.broadcast(c.roomCode, "room.member_left", map[string]any{"memberId": c.memberID})
		}
	}
}

func (h *Hub) broadcast(roomCode, eventType string, payload any) {
	data, err := json.Marshal(Envelope{V: 1, Type: eventType, EventID: newEventID(), RoomID: roomCode, SentAt: time.Now().UnixMilli(), Payload: mustJSON(payload)})
	if err != nil {
		return
	}
	h.mu.RLock()
	targets := make([]*client, 0, len(h.clients[roomCode]))
	for c := range h.clients[roomCode] {
		targets = append(targets, c)
	}
	h.mu.RUnlock()
	for _, c := range targets {
		select {
		case c.send <- data:
		default:
			c.stop()
		}
	}
}

func (h *Hub) StartSnapshots(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 10 * time.Second
	}
	ticker := time.NewTicker(interval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				for _, code := range h.manager.RoomCodes() {
					view, err := h.manager.Snapshot(code)
					if err == nil {
						h.broadcast(code, "playback.snapshot", map[string]any{"state": view.Playback, "room": view, "reason": "periodic"})
					}
				}
			}
		}
	}()
}

func (c *client) stop() { c.stopOnce.Do(func() { close(c.done); _ = c.conn.Close() }) }

func (c *client) enqueueEvent(eventType, eventID string, payload any) error {
	data, err := json.Marshal(Envelope{V: 1, Type: eventType, EventID: eventID, RoomID: c.roomCode, SentAt: time.Now().UnixMilli(), Payload: mustJSON(payload)})
	if err != nil {
		return err
	}
	select {
	case c.send <- data:
		return nil
	case <-c.done:
		return errors.New("connection closed")
	default:
		c.stop()
		return errors.New("client outbound queue is full")
	}
}

func (c *client) writePump() {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	defer c.stop()
	for {
		select {
		case <-c.done:
			return
		case data := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(8 * time.Second))
			if err := c.conn.WriteMessage(websocket.TextMessage, data); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.WriteControl(websocket.PingMessage, []byte("wp"), time.Now().Add(5*time.Second))
		}
	}
}

func (c *client) readPump() {
	defer func() { c.hub.unregister(c, true); c.stop() }()
	c.conn.SetReadLimit(maxFrameBytes)
	_ = c.conn.SetReadDeadline(time.Now().Add(70 * time.Second))
	c.conn.SetPongHandler(func(string) error { return c.conn.SetReadDeadline(time.Now().Add(70 * time.Second)) })
	for {
		_, data, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		_ = c.conn.SetReadDeadline(time.Now().Add(70 * time.Second))
		c.handle(data)
	}
}

func (c *client) handle(data []byte) {
	var e Envelope
	if err := json.Unmarshal(data, &e); err != nil {
		_ = c.enqueueEvent("error", newEventID(), map[string]string{"code": "invalid_json", "message": "Message must be a valid protocol envelope."})
		return
	}
	if e.V != 1 || e.Type == "" || len(e.Type) > 64 || len(e.EventID) > 128 || e.RoomID != "" && e.RoomID != c.roomCode {
		_ = c.enqueueEvent("error", newEventID(), map[string]string{"code": "invalid_envelope", "message": "Unsupported or invalid event envelope."})
		return
	}
	if e.EventID != "" && c.duplicate(e.EventID) {
		return
	}
	switch e.Type {
	case "connection.ping":
		if !c.allow("clock", 20, time.Second) {
			return
		}
		var p struct {
			ClientSentAt int64 `json:"clientSentAt"`
		}
		if decodePayload(e.Payload, &p) != nil || p.ClientSentAt <= 0 {
			return
		}
		received := time.Now().UnixMilli()
		sent := time.Now().UnixMilli()
		_ = c.enqueueEvent("connection.pong", e.EventID, map[string]int64{"clientSentAt": p.ClientSentAt, "serverReceivedAt": received, "serverSentAt": sent})
	case "playback.command":
		if !c.allow("playback", 12, 5*time.Second) {
			c.reject("", "rate_limited", "Playback commands are arriving too quickly.")
			return
		}
		var input rooms.CommandInput
		if decodePayload(e.Payload, &input) != nil {
			c.reject(input.CommandID, "invalid_payload", "Playback command was not valid.")
			return
		}
		input.EventID = e.EventID
		input.MemberID = c.memberID
		commit, err := c.hub.manager.ApplyCommand(c.roomCode, input)
		if err != nil {
			c.reject(input.CommandID, commandErrorCode(err), err.Error())
			return
		}
		c.hub.broadcast(c.roomCode, "playback.commit", commit)
	case "playback.buffering":
		var p struct {
			Buffering bool `json:"buffering"`
		}
		if decodePayload(e.Payload, &p) != nil {
			return
		}
		view, err := c.hub.manager.SetBuffering(c.roomCode, c.memberID, p.Buffering)
		if err == nil {
			c.hub.broadcast(c.roomCode, "room.state", map[string]any{"room": view, "reason": "buffering"})
		}
	case "playback.ready":
		var p struct {
			Ready bool `json:"ready"`
		}
		if decodePayload(e.Payload, &p) != nil {
			return
		}
		view, err := c.hub.manager.SetReady(c.roomCode, c.memberID, p.Ready)
		if err == nil {
			c.hub.broadcast(c.roomCode, "room.state", map[string]any{"room": view, "reason": "ready"})
		}
	case "room.sync_request":
		view, err := c.hub.manager.Snapshot(c.roomCode)
		if err == nil {
			_ = c.enqueueEvent("room.state", newEventID(), map[string]any{"room": view, "reason": "version_gap"})
			messages, _ := c.hub.manager.RecentChat(c.roomCode, 50)
			for _, message := range messages {
				_ = c.enqueueEvent("chat.message", newEventID(), message)
			}
		}
	case "chat.send":
		if !c.allow("chat", 5, 10*time.Second) {
			c.reject("", "rate_limited", "Please slow down before sending another message.")
			return
		}
		var p struct {
			Content       string  `json:"content"`
			VideoPosition float64 `json:"videoPosition"`
		}
		if decodePayload(e.Payload, &p) != nil {
			return
		}
		p.Content = strings.TrimSpace(strings.Map(func(r rune) rune {
			if (unicode.IsControl(r) && r != '\n' && r != '\t') || r == 0x7f {
				return -1
			}
			return r
		}, p.Content))
		if p.Content == "" || !utf8.ValidString(p.Content) || utf8.RuneCountInString(p.Content) > 500 || math.IsNaN(p.VideoPosition) || math.IsInf(p.VideoPosition, 0) || p.VideoPosition < 0 {
			return
		}
		msg := rooms.ChatMessage{ID: newEventID(), MemberID: c.memberID, Content: p.Content, VideoPosition: p.VideoPosition}
		if err := c.hub.manager.AddChat(c.roomCode, msg); err != nil {
			c.reject("", "chat_unavailable", "Message could not be saved.")
			return
		}
		messages, _ := c.hub.manager.RecentChat(c.roomCode, 1)
		if len(messages) > 0 {
			c.hub.broadcast(c.roomCode, "chat.message", messages[len(messages)-1])
		}
	case "reaction.send":
		if !c.allow("reaction", 10, 10*time.Second) {
			return
		}
		var p struct {
			Emoji string `json:"emoji"`
		}
		if decodePayload(e.Payload, &p) != nil || !reactionAllowlist[p.Emoji] {
			return
		}
		view, err := c.hub.manager.Snapshot(c.roomCode)
		if err != nil {
			return
		}
		var name string
		for _, m := range view.Members {
			if m.ID == c.memberID {
				name = m.Name
				break
			}
		}
		c.hub.broadcast(c.roomCode, "reaction.broadcast", map[string]any{"reactionId": newEventID(), "memberId": c.memberID, "username": name, "emoji": p.Emoji, "createdAt": time.Now().UnixMilli()})
	case "room.leave":
		c.stop()
	default:
		_ = c.enqueueEvent("error", newEventID(), map[string]string{"code": "unknown_event", "message": "That event is not supported by this server."})
	}
}

func (c *client) reject(commandID, code, message string) {
	version := uint64(0)
	if view, err := c.hub.manager.Snapshot(c.roomCode); err == nil {
		version = view.Playback.Version
	}
	_ = c.enqueueEvent("command.rejected", newEventID(), map[string]any{"commandId": commandID, "code": code, "message": message, "currentVersion": version})
}
func (c *client) duplicate(id string) bool {
	c.seenMu.Lock()
	defer c.seenMu.Unlock()
	now := time.Now().UnixMilli()
	for key, at := range c.seen {
		if now-at > 600000 {
			delete(c.seen, key)
		}
	}
	if _, ok := c.seen[id]; ok {
		return true
	}
	c.seen[id] = now
	return false
}
func (c *client) allow(key string, max int, window time.Duration) bool {
	c.rateMu.Lock()
	defer c.rateMu.Unlock()
	now := time.Now()
	item := c.rates[key]
	if now.Sub(item.started) > window {
		item = rateWindow{started: now}
	}
	item.count++
	c.rates[key] = item
	return item.count <= max
}

func AllowedOrigin(raw string) bool {
	if raw == "" {
		return os.Getenv("APP_ENV") != "production"
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" || u.User != nil || u.Path != "" && u.Path != "/" || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	allowed := strings.Split(os.Getenv("WATCHPARTY_WEB_ORIGINS"), ",")
	for _, item := range allowed {
		if strings.TrimSpace(item) == raw {
			return true
		}
	}
	prod := os.Getenv("APP_ENV") == "production"
	if u.Scheme == "chrome-extension" && u.Path == "" {
		if prod {
			for _, item := range strings.Split(os.Getenv("WATCHPARTY_EXTENSION_ORIGINS"), ",") {
				if strings.TrimSpace(item) == raw {
					return true
				}
			}
			return false
		}
		return true
	}
	if !prod && (raw == "http://localhost:3000" || raw == "http://127.0.0.1:3000" || raw == "http://localhost" || raw == "http://127.0.0.1") {
		return true
	}
	if !prod && strings.HasSuffix(u.Hostname(), ".manus.computer") {
		host := u.Hostname()
		return strings.HasPrefix(host, "8328-") || strings.HasPrefix(host, "8080-")
	}
	return false
}

func decodePayload(raw json.RawMessage, dest any) error {
	if len(raw) == 0 {
		return errors.New("payload missing")
	}
	return json.Unmarshal(raw, dest)
}
func mustJSON(v any) json.RawMessage { b, _ := json.Marshal(v); return b }
func newEventID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
func commandErrorCode(err error) string {
	switch {
	case errors.Is(err, rooms.ErrNotHost):
		return "host_only"
	case errors.Is(err, rooms.ErrStaleVersion):
		return "stale_version"
	case errors.Is(err, rooms.ErrDuplicate):
		return "duplicate"
	case errors.Is(err, rooms.ErrInvalidCommand):
		return "invalid_command"
	case errors.Is(err, rooms.ErrNotFound):
		return "not_member"
	default:
		return "command_rejected"
	}
}
func ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return r.RemoteAddr
}
