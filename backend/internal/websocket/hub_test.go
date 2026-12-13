package websocket

import (
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"watchparty/backend/internal/rooms"
)

func TestHostPlaybackCommitDeliveredToIndependentRoomSockets(t *testing.T) {
	manager, err := rooms.NewManager(nil)
	if err != nil {
		t.Fatal(err)
	}
	host, err := manager.Create(rooms.CreateInput{Source: "youtube", ContentID: "abcdefghijk", DisplayName: "Host", Creator: "extension"})
	if err != nil {
		t.Fatal(err)
	}
	guest, err := manager.Join(host.Room.Code, rooms.JoinInput{Source: "youtube", ContentID: "abcdefghijk", DisplayName: "Guest"})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(NewHub(manager).Handler())
	defer server.Close()
	connect := func(ticket string) *websocket.Conn {
		t.Helper()
		u, _ := url.Parse("ws" + strings.TrimPrefix(server.URL, "http") + "/ws")
		q := u.Query()
		q.Set("ticket", ticket)
		u.RawQuery = q.Encode()
		conn, _, dialErr := websocket.DefaultDialer.Dial(u.String(), nil)
		if dialErr != nil {
			t.Fatalf("dial room socket: %v", dialErr)
		}
		_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		return conn
	}
	hostWS := connect(host.Ticket)
	defer hostWS.Close()
	guestWS := connect(guest.Ticket)
	defer guestWS.Close()
	readType := func(conn *websocket.Conn, want string) Envelope {
		t.Helper()
		for {
			var e Envelope
			if err := conn.ReadJSON(&e); err != nil {
				t.Fatalf("waiting for %s: %v", want, err)
			}
			if e.Type == want {
				return e
			}
		}
	}
	// Drain each connection's ready/state/member notifications before the playback intent.
	readType(hostWS, "connection.ready")
	readType(guestWS, "connection.ready")
	command := map[string]any{"commandId": "test-play-1", "expectedVersion": 1, "action": "play", "rttMs": 40}
	envelope, err := NewEnvelope("playback.command", "test-event-1", host.Room.Code, time.Now().UnixMilli(), command)
	if err != nil {
		t.Fatal(err)
	}
	if err = hostWS.WriteJSON(envelope); err != nil {
		t.Fatalf("send host command: %v", err)
	}
	for _, conn := range []*websocket.Conn{hostWS, guestWS} {
		commit := readType(conn, "playback.commit")
		var payload struct {
			CommandID string              `json:"commandId"`
			State     rooms.PlaybackState `json:"state"`
		}
		if err = json.Unmarshal(commit.Payload, &payload); err != nil {
			t.Fatal(err)
		}
		if payload.CommandID != "test-play-1" || payload.State.Status != "PLAYING" || payload.State.Version != 2 {
			t.Fatalf("unexpected committed playback: %+v", payload)
		}
	}
}
