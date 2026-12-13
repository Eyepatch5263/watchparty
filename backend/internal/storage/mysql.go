package storage

import (
	"database/sql"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	mysql "github.com/go-sql-driver/mysql"
	"watchparty/backend/internal/rooms"
)

type MySQL struct{ db *sql.DB }

func OpenFromEnv() (rooms.Store, error) {
	raw := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if raw == "" {
		return NewMemory(), nil
	}
	u, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	if u.Scheme != "mysql" {
		return nil, fmt.Errorf("DATABASE_URL must use mysql:// for this project's managed database")
	}
	password, _ := u.User.Password()
	cfg := mysql.NewConfig()
	cfg.User = u.User.Username()
	cfg.Passwd = password
	cfg.Net = "tcp"
	port := u.Port()
	if port == "" {
		port = "3306"
	}
	cfg.Addr = net.JoinHostPort(u.Hostname(), port)
	cfg.DBName = strings.TrimPrefix(u.Path, "/")
	cfg.ParseTime = true
	cfg.Collation = "utf8mb4_unicode_ci"
	cfg.Timeout = 5 * time.Second
	cfg.ReadTimeout = 8 * time.Second
	cfg.WriteTimeout = 8 * time.Second
	cfg.Params = map[string]string{"charset": "utf8mb4"}
	ssl := strings.ToLower(u.Query().Get("ssl"))
	if ssl != "" && ssl != "false" && ssl != "0" {
		cfg.TLSConfig = "true"
	}
	db, err := sql.Open("mysql", cfg.FormatDSN())
	if err != nil {
		return nil, fmt.Errorf("open MySQL: %w", err)
	}
	db.SetMaxOpenConns(8)
	db.SetMaxIdleConns(2)
	db.SetConnMaxIdleTime(3 * time.Minute)
	db.SetConnMaxLifetime(4 * time.Minute)
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("connect managed database: %w", err)
	}
	store := &MySQL{db: db}
	if err := store.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return store, nil
}

func (s *MySQL) migrate() error {
	dir := os.Getenv("WATCHPARTY_MIGRATIONS_DIR")
	if dir == "" {
		dir = "migrations"
	}
	path := filepath.Join(dir, "001_init.sql")
	sqlText, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("read migration %s: %w", path, err)
	}
	for _, statement := range strings.Split(string(sqlText), ";") {
		statement = strings.TrimSpace(statement)
		if statement == "" {
			continue
		}
		if _, err := s.db.Exec(statement); err != nil {
			return fmt.Errorf("apply additive migration: %w", err)
		}
	}
	return nil
}

func (s *MySQL) LoadRooms() ([]rooms.RoomRecord, error) {
	rows, err := s.db.Query(`SELECT code,source,content_id,title,host_id,status,position,playback_rate,updated_at,state_version,duration,created_at,claim_hash,claim_expires FROM watch_rooms WHERE created_at >= ?`, time.Now().Add(-24*time.Hour).UnixMilli())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []rooms.RoomRecord
	for rows.Next() {
		var r rooms.RoomRecord
		if err := rows.Scan(&r.Code, &r.Source, &r.ContentID, &r.Title, &r.HostID, &r.Playback.Status, &r.Playback.Position, &r.Playback.PlaybackRate, &r.Playback.UpdatedAt, &r.Playback.Version, &r.Duration, &r.CreatedAt, &r.ClaimHash, &r.ClaimExpires); err != nil {
			return nil, err
		}
		r.Playback.Source, r.Playback.ContentID = r.Source, r.ContentID
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *MySQL) LoadMembers(code string) ([]rooms.MemberRecord, error) {
	rows, err := s.db.Query(`SELECT room_code,member_id,display_name,role,resume_hash,joined_at FROM watch_room_members WHERE room_code=?`, code)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []rooms.MemberRecord
	for rows.Next() {
		var m rooms.MemberRecord
		if err := rows.Scan(&m.RoomCode, &m.ID, &m.Name, &m.Role, &m.ResumeHash, &m.JoinedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *MySQL) SaveRoom(r rooms.RoomRecord) error {
	_, err := s.db.Exec(`INSERT INTO watch_rooms(code,source,content_id,title,host_id,status,position,playback_rate,updated_at,state_version,duration,created_at,claim_hash,claim_expires) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE source=VALUES(source),content_id=VALUES(content_id),title=VALUES(title),host_id=VALUES(host_id),status=VALUES(status),position=VALUES(position),playback_rate=VALUES(playback_rate),updated_at=VALUES(updated_at),state_version=VALUES(state_version),duration=VALUES(duration),claim_hash=VALUES(claim_hash),claim_expires=VALUES(claim_expires)`, r.Code, r.Source, r.ContentID, r.Title, r.HostID, r.Playback.Status, r.Playback.Position, r.Playback.PlaybackRate, r.Playback.UpdatedAt, r.Playback.Version, r.Duration, r.CreatedAt, r.ClaimHash, r.ClaimExpires)
	return err
}

func (s *MySQL) SaveMember(m rooms.MemberRecord) error {
	_, err := s.db.Exec(`INSERT INTO watch_room_members(room_code,member_id,display_name,role,resume_hash,joined_at) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE display_name=VALUES(display_name),role=VALUES(role),resume_hash=VALUES(resume_hash)`, m.RoomCode, m.ID, m.Name, m.Role, m.ResumeHash, m.JoinedAt)
	return err
}

func (s *MySQL) SaveChat(code string, m rooms.ChatMessage) error {
	_, err := s.db.Exec(`INSERT INTO watch_chat_messages(message_id,room_code,member_id,username,content,video_position,created_at) VALUES(?,?,?,?,?,?,?)`, m.ID, code, m.MemberID, m.Username, m.Content, m.VideoPosition, m.CreatedAt)
	return err
}

func (s *MySQL) LoadChat(code string, limit int) ([]rooms.ChatMessage, error) {
	if limit < 1 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	rows, err := s.db.Query(`SELECT message_id,member_id,username,content,video_position,created_at FROM watch_chat_messages WHERE room_code=? ORDER BY created_at DESC LIMIT ?`, code, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []rooms.ChatMessage
	for rows.Next() {
		var m rooms.ChatMessage
		if err := rows.Scan(&m.ID, &m.MemberID, &m.Username, &m.Content, &m.VideoPosition, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}

func (s *MySQL) Close() error {
	if s.db != nil {
		return s.db.Close()
	}
	return nil
}
