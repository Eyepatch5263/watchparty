package rooms

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	ErrNotFound        = errors.New("room not found")
	ErrContentMismatch = errors.New("this room is for a different video")
	ErrInvalidClaim    = errors.New("host setup code is invalid or expired")
	ErrInvalidResume   = errors.New("room resume credential is invalid")
	ErrInvalidTicket   = errors.New("ticket is invalid, expired, or already used")
	ErrNotHost         = errors.New("only the host can control playback")
	ErrStaleVersion    = errors.New("room state changed; synchronize and try again")
	ErrDuplicate       = errors.New("duplicate event")
	ErrInvalidCommand  = errors.New("invalid playback command")
)

const roomAlphabet = "23456789abcdefghjkmnpqrstuvwxyz"

type Manager struct {
	mu      sync.RWMutex
	rooms   map[string]*Room
	tickets map[string]ticketGrant
	store   Store
	now     func() time.Time
}

type ticketGrant struct {
	roomCode string
	memberID string
	expires  int64
}

type CreateInput struct {
	Source      string  `json:"source"`
	ContentID   string  `json:"contentId"`
	Title       string  `json:"title"`
	DisplayName string  `json:"displayName"`
	Duration    float64 `json:"duration"`
	Creator     string  `json:"creator"`
}

type Bootstrap struct {
	Room        RoomView `json:"room"`
	Member      Member   `json:"member,omitempty"`
	ResumeToken string   `json:"resumeToken,omitempty"`
	Ticket      string   `json:"ticket,omitempty"`
	ClaimCode   string   `json:"claimCode,omitempty"`
}

type JoinInput struct {
	Source      string  `json:"source"`
	ContentID   string  `json:"contentId"`
	DisplayName string  `json:"displayName"`
	Duration    float64 `json:"duration"`
}

type ClaimInput struct {
	ClaimCode   string  `json:"claimCode"`
	Source      string  `json:"source"`
	ContentID   string  `json:"contentId"`
	DisplayName string  `json:"displayName"`
	Duration    float64 `json:"duration"`
}

type CommandInput struct {
	EventID         string  `json:"eventId"`
	CommandID       string  `json:"commandId"`
	MemberID        string  `json:"memberId"`
	ExpectedVersion uint64  `json:"expectedVersion"`
	Action          string  `json:"action"`
	Position        float64 `json:"position"`
	PlaybackRate    float64 `json:"playbackRate"`
	RTTMs           float64 `json:"rttMs"`
}

type Commit struct {
	CommandID      string        `json:"commandId"`
	OriginMemberID string        `json:"originMemberId"`
	Action         string        `json:"action"`
	State          PlaybackState `json:"state"`
	EffectiveAt    int64         `json:"effectiveAt"`
}

type TicketIdentity struct {
	RoomCode string
	MemberID string
}

func NewManager(store Store) (*Manager, error) {
	m := &Manager{rooms: make(map[string]*Room), tickets: make(map[string]ticketGrant), store: store, now: time.Now}
	if store == nil {
		return m, nil
	}
	records, err := store.LoadRooms()
	if err != nil {
		return nil, fmt.Errorf("load rooms: %w", err)
	}
	for _, rec := range records {
		if m.now().UnixMilli()-rec.CreatedAt > int64((24 * time.Hour).Milliseconds()) {
			continue
		}
		r := &Room{mu: newLock(), commandMu: newLock(), Code: rec.Code, Source: rec.Source, ContentID: rec.ContentID, Title: rec.Title, HostID: rec.HostID, Duration: rec.Duration, CreatedAt: rec.CreatedAt, Playback: rec.Playback, Members: make(map[string]*Member), ClaimHash: rec.ClaimHash, ClaimExpires: rec.ClaimExpires, SeenEvents: make(map[string]int64), SeenCommands: make(map[string]int64)}
		members, loadErr := store.LoadMembers(rec.Code)
		if loadErr != nil {
			return nil, fmt.Errorf("load members for %s: %w", rec.Code, loadErr)
		}
		for _, saved := range members {
			r.Members[saved.ID] = &Member{ID: saved.ID, Name: saved.Name, Role: saved.Role, Online: false, Buffering: false, Ready: false, JoinedAt: saved.JoinedAt, ResumeHash: saved.ResumeHash}
		}
		if len(r.Members) > 0 {
			m.rooms[r.Code] = r
		}
	}
	return m, nil
}

func (m *Manager) Close() error {
	if m.store != nil {
		return m.store.Close()
	}
	return nil
}

func (m *Manager) Create(input CreateInput) (Bootstrap, error) {
	if !validContent(input.Source, input.ContentID) {
		return Bootstrap{}, fmt.Errorf("source must be youtube or html5 and contentId must be present")
	}
	creator := input.Creator
	if creator == "" {
		creator = "extension"
	}
	if creator != "extension" && creator != "web" {
		return Bootstrap{}, fmt.Errorf("creator must be extension or web")
	}
	code, err := randomCode(8)
	if err != nil {
		return Bootstrap{}, err
	}
	hostID, err := randomToken(18)
	if err != nil {
		return Bootstrap{}, err
	}
	now := m.now().UnixMilli()
	name := cleanName(input.DisplayName, "Host")
	room := &Room{mu: newLock(), commandMu: newLock(), Code: code, Source: input.Source, ContentID: input.ContentID, Title: cleanTitle(input.Title), HostID: hostID, Duration: cleanDuration(input.Duration), CreatedAt: now, Playback: PlaybackState{Source: input.Source, ContentID: input.ContentID, Status: "PAUSED", Position: 0, PlaybackRate: 1, UpdatedAt: now, Version: 1}, Members: make(map[string]*Member), SeenEvents: make(map[string]int64), SeenCommands: make(map[string]int64)}
	member := &Member{ID: hostID, Name: name, Role: "host", JoinedAt: now}
	var resumeToken, claimCode, tokenHash string
	if creator == "web" {
		claimCode, err = randomCode(10)
		if err != nil {
			return Bootstrap{}, err
		}
		room.ClaimHash = hashSecret(claimCode)
		room.ClaimExpires = now + int64((10 * time.Minute).Milliseconds())
	} else {
		resumeToken, err = randomToken(32)
		if err != nil {
			return Bootstrap{}, err
		}
		tokenHash = hashSecret(resumeToken)
		member.ResumeHash = tokenHash
	}
	room.Members[hostID] = member
	if m.store != nil {
		if err := m.store.SaveRoom(room.record()); err != nil {
			return Bootstrap{}, fmt.Errorf("persist room: %w", err)
		}
		if creator == "extension" {
			if err := m.store.SaveMember(MemberRecord{RoomCode: code, ID: hostID, Name: name, Role: "host", ResumeHash: tokenHash, JoinedAt: now}); err != nil {
				return Bootstrap{}, fmt.Errorf("persist host: %w", err)
			}
		}
	}
	m.mu.Lock()
	m.rooms[code] = room
	m.mu.Unlock()
	if creator == "web" {
		return Bootstrap{Room: roomSnapshot(room, now), ClaimCode: claimCode}, nil
	}
	ticket, err := m.IssueTicket(code, resumeToken)
	if err != nil {
		return Bootstrap{}, err
	}
	return Bootstrap{Room: roomSnapshot(room, now), Member: *member, ResumeToken: resumeToken, Ticket: ticket}, nil
}

func (m *Manager) Join(code string, input JoinInput) (Bootstrap, error) {
	r, err := m.getRoom(strings.ToUpper(strings.TrimSpace(code)))
	if err != nil {
		return Bootstrap{}, err
	}
	r.mu.Lock()
	if input.Source != r.Source || input.ContentID != r.ContentID {
		r.mu.Unlock()
		return Bootstrap{}, ErrContentMismatch
	}
	memberID, err := randomToken(18)
	if err != nil {
		r.mu.Unlock()
		return Bootstrap{}, err
	}
	resume, err := randomToken(32)
	if err != nil {
		r.mu.Unlock()
		return Bootstrap{}, err
	}
	now := m.now().UnixMilli()
	member := &Member{ID: memberID, Name: cleanName(input.DisplayName, "Guest"), Role: "guest", JoinedAt: now, ResumeHash: hashSecret(resume)}
	r.Members[memberID] = member
	if r.Duration == 0 {
		r.Duration = cleanDuration(input.Duration)
	}
	rec := r.record()
	r.mu.Unlock()
	if m.store != nil {
		if err := m.store.SaveRoom(rec); err != nil {
			return Bootstrap{}, fmt.Errorf("persist room join: %w", err)
		}
		if err := m.store.SaveMember(MemberRecord{RoomCode: rec.Code, ID: memberID, Name: member.Name, Role: "guest", ResumeHash: member.ResumeHash, JoinedAt: now}); err != nil {
			return Bootstrap{}, fmt.Errorf("persist member: %w", err)
		}
	}
	ticket, err := m.IssueTicket(rec.Code, resume)
	if err != nil {
		return Bootstrap{}, err
	}
	r.mu.Lock()
	view := r.view(m.now().UnixMilli())
	r.mu.Unlock()
	return Bootstrap{Room: view, Member: *member, ResumeToken: resume, Ticket: ticket}, nil
}

func (m *Manager) Claim(code string, input ClaimInput) (Bootstrap, error) {
	r, err := m.getRoom(strings.ToUpper(strings.TrimSpace(code)))
	if err != nil {
		return Bootstrap{}, err
	}
	r.commandMu.Lock()
	defer r.commandMu.Unlock()
	r.mu.Lock()
	now := m.now().UnixMilli()
	if r.ClaimHash == "" || now > r.ClaimExpires || subtle.ConstantTimeCompare([]byte(r.ClaimHash), []byte(hashSecret(input.ClaimCode))) != 1 {
		r.mu.Unlock()
		return Bootstrap{}, ErrInvalidClaim
	}
	if input.Source != r.Source || input.ContentID != r.ContentID {
		r.mu.Unlock()
		return Bootstrap{}, ErrContentMismatch
	}
	member := r.Members[r.HostID]
	if member == nil {
		r.mu.Unlock()
		return Bootstrap{}, ErrNotFound
	}
	resume, err := randomToken(32)
	if err != nil {
		r.mu.Unlock()
		return Bootstrap{}, err
	}
	member.ResumeHash = hashSecret(resume)
	if input.DisplayName != "" {
		member.Name = cleanName(input.DisplayName, "Host")
	}
	r.ClaimHash, r.ClaimExpires = "", 0
	if r.Duration == 0 {
		r.Duration = cleanDuration(input.Duration)
	}
	rec, memberRec := r.record(), MemberRecord{RoomCode: r.Code, ID: member.ID, Name: member.Name, Role: "host", ResumeHash: member.ResumeHash, JoinedAt: member.JoinedAt}
	view := r.view(now)
	r.mu.Unlock()
	if m.store != nil {
		if err := m.store.SaveRoom(rec); err != nil {
			return Bootstrap{}, fmt.Errorf("persist host claim: %w", err)
		}
		if err := m.store.SaveMember(memberRec); err != nil {
			return Bootstrap{}, fmt.Errorf("persist host identity: %w", err)
		}
	}
	ticket, err := m.IssueTicket(code, resume)
	if err != nil {
		return Bootstrap{}, err
	}
	return Bootstrap{Room: view, Member: *member, ResumeToken: resume, Ticket: ticket}, nil
}

func (m *Manager) IssueTicket(code, resumeToken string) (string, error) {
	r, err := m.getRoom(strings.ToUpper(strings.TrimSpace(code)))
	if err != nil {
		return "", err
	}
	tokenHash := hashSecret(resumeToken)
	r.mu.Lock()
	var memberID string
	for id, member := range r.Members {
		if member.ResumeHash != "" && subtle.ConstantTimeCompare([]byte(member.ResumeHash), []byte(tokenHash)) == 1 {
			memberID = id
			break
		}
	}
	r.mu.Unlock()
	if memberID == "" {
		return "", ErrInvalidResume
	}
	value, err := randomToken(32)
	if err != nil {
		return "", err
	}
	ticketHash := hashSecret(value)
	m.mu.Lock()
	m.expireTicketsLocked()
	m.tickets[ticketHash] = ticketGrant{roomCode: r.Code, memberID: memberID, expires: m.now().Add(60 * time.Second).UnixMilli()}
	m.mu.Unlock()
	return value, nil
}

func (m *Manager) ConsumeTicket(value string) (TicketIdentity, error) {
	h := hashSecret(value)
	m.mu.Lock()
	defer m.mu.Unlock()
	grant, ok := m.tickets[h]
	delete(m.tickets, h)
	if !ok || grant.expires < m.now().UnixMilli() {
		return TicketIdentity{}, ErrInvalidTicket
	}
	return TicketIdentity{RoomCode: grant.roomCode, MemberID: grant.memberID}, nil
}

func (m *Manager) Snapshot(code string) (RoomView, error) {
	r, err := m.getRoom(strings.ToUpper(strings.TrimSpace(code)))
	if err != nil {
		return RoomView{}, err
	}
	r.mu.Lock()
	view := r.view(m.now().UnixMilli())
	r.mu.Unlock()
	return view, nil
}

func (m *Manager) RoomsExpired() []string {
	cutoff := m.now().Add(-24 * time.Hour).UnixMilli()
	m.mu.Lock()
	defer m.mu.Unlock()
	var removed []string
	for code, r := range m.rooms {
		r.mu.Lock()
		expired := r.CreatedAt < cutoff
		r.mu.Unlock()
		if expired {
			delete(m.rooms, code)
			removed = append(removed, code)
		}
	}
	return removed
}

func (m *Manager) SetPresence(code, memberID string, online bool) (RoomView, error) {
	r, err := m.getRoom(code)
	if err != nil {
		return RoomView{}, err
	}
	r.mu.Lock()
	member := r.Members[memberID]
	if member == nil {
		r.mu.Unlock()
		return RoomView{}, ErrNotFound
	}
	member.Online = online
	if !online {
		member.Buffering = false
		member.Ready = false
	}
	view := r.view(m.now().UnixMilli())
	r.mu.Unlock()
	return view, nil
}

func (m *Manager) SetBuffering(code, memberID string, buffering bool) (RoomView, error) {
	r, err := m.getRoom(code)
	if err != nil {
		return RoomView{}, err
	}
	r.mu.Lock()
	member := r.Members[memberID]
	if member == nil {
		r.mu.Unlock()
		return RoomView{}, ErrNotFound
	}
	member.Buffering = buffering
	if !buffering {
		member.Ready = true
	}
	view := r.view(m.now().UnixMilli())
	r.mu.Unlock()
	return view, nil
}

func (m *Manager) SetReady(code, memberID string, ready bool) (RoomView, error) {
	r, err := m.getRoom(code)
	if err != nil {
		return RoomView{}, err
	}
	r.mu.Lock()
	member := r.Members[memberID]
	if member == nil {
		r.mu.Unlock()
		return RoomView{}, ErrNotFound
	}
	member.Ready = ready
	view := r.view(m.now().UnixMilli())
	r.mu.Unlock()
	return view, nil
}

func (m *Manager) ApplyCommand(code string, input CommandInput) (Commit, error) {
	r, err := m.getRoom(code)
	if err != nil {
		return Commit{}, err
	}
	r.commandMu.Lock()
	defer r.commandMu.Unlock()
	r.mu.Lock()
	now := m.now().UnixMilli()
	member := r.Members[input.MemberID]
	if member == nil {
		r.mu.Unlock()
		return Commit{}, ErrNotFound
	}
	if member.Role != "host" || member.ID != r.HostID {
		r.mu.Unlock()
		return Commit{}, ErrNotHost
	}
	if input.EventID == "" || input.CommandID == "" {
		r.mu.Unlock()
		return Commit{}, ErrInvalidCommand
	}
	if isDuplicate(r.SeenEvents, input.EventID, now) || isDuplicate(r.SeenCommands, input.CommandID, now) {
		r.mu.Unlock()
		return Commit{}, ErrDuplicate
	}
	if input.ExpectedVersion != r.Playback.Version {
		r.mu.Unlock()
		return Commit{}, ErrStaleVersion
	}
	state := r.Playback
	currentPosition := state.Position
	if state.Status == "PLAYING" {
		currentPosition += math.Max(0, float64(now-state.UpdatedAt)/1000) * state.PlaybackRate
	}
	if r.Duration > 0 && currentPosition > r.Duration {
		currentPosition = r.Duration
	}
	switch input.Action {
	case "play":
		state.Status = "PLAYING"
		state.Position = currentPosition
	case "pause":
		state.Status = "PAUSED"
		state.Position = currentPosition
	case "seek":
		if math.IsNaN(input.Position) || math.IsInf(input.Position, 0) || input.Position < 0 || r.Duration > 0 && input.Position > r.Duration+1 {
			r.mu.Unlock()
			return Commit{}, ErrInvalidCommand
		}
		state.Position = input.Position
	case "rate":
		if input.PlaybackRate < 0.25 || input.PlaybackRate > 4 || math.IsNaN(input.PlaybackRate) || math.IsInf(input.PlaybackRate, 0) {
			r.mu.Unlock()
			return Commit{}, ErrInvalidCommand
		}
		state.PlaybackRate = input.PlaybackRate
		state.Position = currentPosition
	default:
		r.mu.Unlock()
		return Commit{}, ErrInvalidCommand
	}
	leadMs := 350.0
	if input.RTTMs >= 0 && input.RTTMs < 400 {
		leadMs = math.Max(300, math.Min(500, 300+input.RTTMs/2))
	}
	effectiveAt := now + int64(leadMs)
	state.UpdatedAt = effectiveAt
	state.Version++
	state.Source, state.ContentID = r.Source, r.ContentID
	rec := r.recordAt(state)
	r.mu.Unlock()
	// The state lock is released before persistence. commandMu preserves commit order while avoiding
	// database/network I/O under the room state lock.
	if m.store != nil {
		if err := m.store.SaveRoom(rec); err != nil {
			return Commit{}, fmt.Errorf("persist playback commit: %w", err)
		}
	}
	r.mu.Lock()
	r.Playback = state
	r.SeenEvents[input.EventID] = now
	r.SeenCommands[input.CommandID] = now
	pruneIDs(r.SeenEvents, now)
	pruneIDs(r.SeenCommands, now)
	r.mu.Unlock()
	return Commit{CommandID: input.CommandID, OriginMemberID: input.MemberID, Action: input.Action, State: state, EffectiveAt: effectiveAt}, nil
}

func (m *Manager) AddChat(code string, message ChatMessage) error {
	r, err := m.getRoom(code)
	if err != nil {
		return err
	}
	r.mu.Lock()
	member := r.Members[message.MemberID]
	if member == nil {
		r.mu.Unlock()
		return ErrNotFound
	}
	message.Username = member.Name
	message.CreatedAt = m.now().UnixMilli()
	r.Chat = append(r.Chat, message)
	if len(r.Chat) > 100 {
		r.Chat = append([]ChatMessage(nil), r.Chat[len(r.Chat)-100:]...)
	}
	r.mu.Unlock()
	if m.store != nil {
		return m.store.SaveChat(r.Code, message)
	}
	return nil
}

func (m *Manager) RecentChat(code string, limit int) ([]ChatMessage, error) {
	if m.store != nil {
		messages, err := m.store.LoadChat(code, limit)
		if err == nil {
			return messages, nil
		}
	}
	r, err := m.getRoom(code)
	if err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	start := len(r.Chat) - limit
	if start < 0 {
		start = 0
	}
	return append([]ChatMessage(nil), r.Chat[start:]...), nil
}

func (m *Manager) getRoom(code string) (*Room, error) {
	m.mu.RLock()
	r := m.rooms[code]
	m.mu.RUnlock()
	if r == nil {
		return nil, ErrNotFound
	}
	return r, nil
}

func roomSnapshot(r *Room, now int64) RoomView { r.mu.Lock(); defer r.mu.Unlock(); return r.view(now) }

func (m *Manager) expireTicketsLocked() {
	now := m.now().UnixMilli()
	for key, grant := range m.tickets {
		if grant.expires < now {
			delete(m.tickets, key)
		}
	}
}
func isDuplicate(items map[string]int64, id string, now int64) bool {
	seen, ok := items[id]
	return ok && now-seen < int64((10*time.Minute).Milliseconds())
}
func pruneIDs(items map[string]int64, now int64) {
	for id, created := range items {
		if now-created > int64((10 * time.Minute).Milliseconds()) {
			delete(items, id)
		}
	}
}
func validContent(source, contentID string) bool {
	return (source == "youtube" || source == "html5") && strings.TrimSpace(contentID) != "" && len(contentID) <= 512
}
func cleanName(name, fallback string) string {
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, name))
	rs := []rune(name)
	if len(rs) > 32 {
		name = string(rs[:32])
	}
	if name == "" {
		return fallback
	}
	return name
}
func cleanTitle(title string) string {
	return cleanName(title, "Shared video")[:min(len(cleanName(title, "Shared video")), 120)]
}
func cleanDuration(duration float64) float64 {
	if duration < 0 || math.IsNaN(duration) || math.IsInf(duration, 0) {
		return 0
	}
	return math.Min(duration, 24*60*60)
}
func hashSecret(value string) string {
	digest := sha256.Sum256([]byte(value))
	return hex.EncodeToString(digest[:])
}
func randomToken(bytes int) (string, error) {
	b := make([]byte, bytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func randomCode(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	for i := range b {
		b[i] = roomAlphabet[int(b[i])%len(roomAlphabet)]
	}
	return strings.ToUpper(string(b)), nil
}

func (m *Manager) RoomCodes() []string {
	m.mu.RLock()
	defer m.mu.RUnlock()
	codes := make([]string, 0, len(m.rooms))
	for code := range m.rooms {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	return codes
}
