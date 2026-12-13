CREATE TABLE IF NOT EXISTS watch_rooms (
  code VARCHAR(16) NOT NULL PRIMARY KEY,
  source VARCHAR(16) NOT NULL,
  content_id VARCHAR(512) NOT NULL,
  title VARCHAR(120) NOT NULL,
  host_id VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL,
  position DOUBLE NOT NULL,
  playback_rate DOUBLE NOT NULL,
  updated_at BIGINT NOT NULL,
  state_version BIGINT UNSIGNED NOT NULL,
  duration DOUBLE NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  claim_hash CHAR(64) NOT NULL DEFAULT '',
  claim_expires BIGINT NOT NULL DEFAULT 0,
  KEY idx_watch_rooms_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS watch_room_members (
  room_code VARCHAR(16) NOT NULL,
  member_id VARCHAR(64) NOT NULL,
  display_name VARCHAR(32) NOT NULL,
  role VARCHAR(16) NOT NULL,
  resume_hash CHAR(64) NOT NULL DEFAULT '',
  joined_at BIGINT NOT NULL,
  PRIMARY KEY (room_code, member_id),
  KEY idx_watch_members_resume (room_code, resume_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS watch_chat_messages (
  message_id VARCHAR(64) NOT NULL PRIMARY KEY,
  room_code VARCHAR(16) NOT NULL,
  member_id VARCHAR(64) NOT NULL,
  username VARCHAR(32) NOT NULL,
  content VARCHAR(500) NOT NULL,
  video_position DOUBLE NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  KEY idx_watch_chat_room_time (room_code, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
