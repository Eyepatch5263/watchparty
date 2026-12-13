package rooms

import (
	"errors"
	"testing"
)

func newTestRoom(t *testing.T) (*Manager, Bootstrap) {
	t.Helper()
	manager, err := NewManager(nil)
	if err != nil {
		t.Fatal(err)
	}
	boot, err := manager.Create(CreateInput{Source: "youtube", ContentID: "abcdefghijk", Title: "Test video", DisplayName: "Host", Creator: "extension", Duration: 120})
	if err != nil {
		t.Fatal(err)
	}
	return manager, boot
}

func TestTicketIsSingleUse(t *testing.T) {
	manager, boot := newTestRoom(t)
	identity, err := manager.ConsumeTicket(boot.Ticket)
	if err != nil {
		t.Fatalf("first consume: %v", err)
	}
	if identity.RoomCode != boot.Room.Code || identity.MemberID != boot.Member.ID {
		t.Fatalf("unexpected identity: %+v", identity)
	}
	if _, err = manager.ConsumeTicket(boot.Ticket); !errors.Is(err, ErrInvalidTicket) {
		t.Fatalf("second consume should fail, got %v", err)
	}
}

func TestPlaybackCommandAuthorizationOrderingAndIdempotency(t *testing.T) {
	manager, host := newTestRoom(t)
	guest, err := manager.Join(host.Room.Code, JoinInput{Source: "youtube", ContentID: "abcdefghijk", DisplayName: "Guest"})
	if err != nil {
		t.Fatal(err)
	}

	guestCommand := CommandInput{EventID: "guest-event", CommandID: "guest-command", MemberID: guest.Member.ID, ExpectedVersion: 1, Action: "play", RTTMs: 80}
	if _, err = manager.ApplyCommand(host.Room.Code, guestCommand); !errors.Is(err, ErrNotHost) {
		t.Fatalf("guest command should be forbidden, got %v", err)
	}

	command := CommandInput{EventID: "host-event-1", CommandID: "host-command-1", MemberID: host.Member.ID, ExpectedVersion: 1, Action: "play", RTTMs: 80}
	commit, err := manager.ApplyCommand(host.Room.Code, command)
	if err != nil {
		t.Fatalf("host play: %v", err)
	}
	if commit.State.Status != "PLAYING" || commit.State.Version != 2 || commit.EffectiveAt < commit.State.UpdatedAt {
		t.Fatalf("invalid commit: %+v", commit)
	}
	if _, err = manager.ApplyCommand(host.Room.Code, command); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("replayed command should be rejected, got %v", err)
	}

	stale := CommandInput{EventID: "host-event-2", CommandID: "host-command-2", MemberID: host.Member.ID, ExpectedVersion: 1, Action: "pause"}
	if _, err = manager.ApplyCommand(host.Room.Code, stale); !errors.Is(err, ErrStaleVersion) {
		t.Fatalf("stale command should be rejected, got %v", err)
	}
}

func TestJoinRejectsDifferentContent(t *testing.T) {
	manager, host := newTestRoom(t)
	_, err := manager.Join(host.Room.Code, JoinInput{Source: "youtube", ContentID: "lmnopqrstuv", DisplayName: "Guest"})
	if !errors.Is(err, ErrContentMismatch) {
		t.Fatalf("expected content mismatch, got %v", err)
	}
}
