package websocket

import "encoding/json"

type Envelope struct {
	V         int             `json:"v"`
	Type      string          `json:"type"`
	EventID   string          `json:"eventId"`
	RequestID string          `json:"requestId,omitempty"`
	RoomID    string          `json:"roomId,omitempty"`
	SentAt    int64           `json:"sentAt"`
	Payload   json.RawMessage `json:"payload"`
}

func NewEnvelope(eventType, eventID, roomID string, sentAt int64, payload any) (Envelope, error) {
	data, err := json.Marshal(payload)
	return Envelope{V: 1, Type: eventType, EventID: eventID, RoomID: roomID, SentAt: sentAt, Payload: data}, err
}

type readyPayload struct {
	Member any `json:"member"`
	Room   any `json:"room"`
}
type statePayload struct {
	Room any `json:"room"`
}
type rejectedPayload struct {
	CommandID      string `json:"commandId"`
	Code           string `json:"code"`
	Message        string `json:"message"`
	CurrentVersion uint64 `json:"currentVersion"`
}
