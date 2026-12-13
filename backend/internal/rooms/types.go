package rooms

import "time"

const ProtocolVersion = 1

type PlaybackState struct {
	Source       string  `json:"source"`
	ContentID    string  `json:"contentId"`
	Status       string  `json:"status"`
	Position     float64 `json:"position"`
	PlaybackRate float64 `json:"playbackRate"`
	UpdatedAt    int64   `json:"updatedAt"`
	Version      uint64  `json:"version"`
}

type Member struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Role       string `json:"role"`
	Online     bool   `json:"online"`
	Buffering  bool   `json:"buffering"`
	Ready      bool   `json:"ready"`
	JoinedAt   int64  `json:"joinedAt"`
	ResumeHash string `json:"-"`
}

type RoomView struct {
	Code      string        `json:"code"`
	Source    string        `json:"source"`
	ContentID string        `json:"contentId"`
	Title     string        `json:"title"`
	HostID    string        `json:"hostId"`
	Playback  PlaybackState `json:"playback"`
	Members   []Member      `json:"members"`
	CreatedAt int64         `json:"createdAt"`
}

type ChatMessage struct {
	ID            string  `json:"messageId"`
	MemberID      string  `json:"memberId"`
	Username      string  `json:"username"`
	Content       string  `json:"content"`
	VideoPosition float64 `json:"videoPosition"`
	CreatedAt     int64   `json:"createdAt"`
}

type RoomRecord struct {
	Code         string
	Source       string
	ContentID    string
	Title        string
	HostID       string
	Playback     PlaybackState
	Duration     float64
	CreatedAt    int64
	ClaimHash    string
	ClaimExpires int64
}

type MemberRecord struct {
	RoomCode   string
	ID         string
	Name       string
	Role       string
	ResumeHash string
	JoinedAt   int64
}

type Store interface {
	LoadRooms() ([]RoomRecord, error)
	LoadMembers(roomCode string) ([]MemberRecord, error)
	SaveRoom(record RoomRecord) error
	SaveMember(record MemberRecord) error
	SaveChat(roomCode string, message ChatMessage) error
	LoadChat(roomCode string, limit int) ([]ChatMessage, error)
	Close() error
}

type Room struct {
	mu           chanLock
	commandMu    chanLock
	Code         string
	Source       string
	ContentID    string
	Title        string
	HostID       string
	Duration     float64
	CreatedAt    int64
	Playback     PlaybackState
	Members      map[string]*Member
	ClaimHash    string
	ClaimExpires int64
	SeenEvents   map[string]int64
	SeenCommands map[string]int64
	Chat         []ChatMessage
}

// chanLock gives explicit TryLock-free ownership semantics to the actor-oriented manager.
// It is an alias wrapper rather than a network-bearing goroutine or channel queue.
type chanLock struct{ ch chan struct{} }

func newLock() chanLock {
	ch := make(chan struct{}, 1)
	ch <- struct{}{}
	return chanLock{ch: ch}
}

func (l chanLock) Lock()   { <-l.ch }
func (l chanLock) Unlock() { l.ch <- struct{}{} }

func (r *Room) record() RoomRecord {
	return RoomRecord{Code: r.Code, Source: r.Source, ContentID: r.ContentID, Title: r.Title, HostID: r.HostID, Playback: r.Playback, Duration: r.Duration, CreatedAt: r.CreatedAt, ClaimHash: r.ClaimHash, ClaimExpires: r.ClaimExpires}
}

func (r *Room) view(now int64) RoomView {
	state := r.Playback
	if state.Status == "PLAYING" && now > state.UpdatedAt {
		state.Position += float64(now-state.UpdatedAt) / 1000 * state.PlaybackRate
	}
	if r.Duration > 0 && state.Position > r.Duration {
		state.Position = r.Duration
	}
	if state.Position < 0 {
		state.Position = 0
	}
	if state.Status == "PLAYING" && r.Duration > 0 && state.Position >= r.Duration {
		state.Status = "PAUSED"
	}
	state.UpdatedAt = now
	members := make([]Member, 0, len(r.Members))
	for _, member := range r.Members {
		copy := *member
		copy.ResumeHash = ""
		members = append(members, copy)
	}
	return RoomView{Code: r.Code, Source: r.Source, ContentID: r.ContentID, Title: r.Title, HostID: r.HostID, Playback: state, Members: members, CreatedAt: r.CreatedAt}
}

func (r *Room) recordAt(state PlaybackState) RoomRecord {
	return RoomRecord{Code: r.Code, Source: r.Source, ContentID: r.ContentID, Title: r.Title, HostID: r.HostID, Playback: state, Duration: r.Duration, CreatedAt: r.CreatedAt, ClaimHash: r.ClaimHash, ClaimExpires: r.ClaimExpires}
}

func nowMs() int64 { return time.Now().UnixMilli() }
