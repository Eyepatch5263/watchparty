package storage

import (
	"sort"
	"sync"

	"watchparty/backend/internal/rooms"
)

type Memory struct {
	mu      sync.RWMutex
	rooms   map[string]rooms.RoomRecord
	members map[string]map[string]rooms.MemberRecord
	chat    map[string][]rooms.ChatMessage
}

func NewMemory() *Memory {
	return &Memory{rooms: map[string]rooms.RoomRecord{}, members: map[string]map[string]rooms.MemberRecord{}, chat: map[string][]rooms.ChatMessage{}}
}
func (s *Memory) LoadRooms() ([]rooms.RoomRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]rooms.RoomRecord, 0, len(s.rooms))
	for _, r := range s.rooms {
		out = append(out, r)
	}
	return out, nil
}
func (s *Memory) LoadMembers(code string) ([]rooms.MemberRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]rooms.MemberRecord, 0, len(s.members[code]))
	for _, m := range s.members[code] {
		out = append(out, m)
	}
	return out, nil
}
func (s *Memory) SaveRoom(r rooms.RoomRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rooms[r.Code] = r
	return nil
}
func (s *Memory) SaveMember(m rooms.MemberRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.members[m.RoomCode] == nil {
		s.members[m.RoomCode] = map[string]rooms.MemberRecord{}
	}
	s.members[m.RoomCode][m.ID] = m
	return nil
}
func (s *Memory) SaveChat(code string, msg rooms.ChatMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.chat[code] = append(s.chat[code], msg)
	if len(s.chat[code]) > 100 {
		s.chat[code] = append([]rooms.ChatMessage(nil), s.chat[code][len(s.chat[code])-100:]...)
	}
	return nil
}
func (s *Memory) LoadChat(code string, limit int) ([]rooms.ChatMessage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	all := s.chat[code]
	if limit > len(all) {
		limit = len(all)
	}
	out := append([]rooms.ChatMessage(nil), all[len(all)-limit:]...)
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt < out[j].CreatedAt })
	return out, nil
}
func (s *Memory) Close() error { return nil }
