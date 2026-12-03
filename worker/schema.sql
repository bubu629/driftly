CREATE TABLE IF NOT EXISTS users (
  tg_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  username TEXT,
  avatar_emoji TEXT DEFAULT '🌊',
  city TEXT DEFAULT 'Unknown',
  lat REAL,
  lng REAL,
  last_active INTEGER NOT NULL,
  last_shake INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bottles (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  content TEXT NOT NULL,
  mood TEXT DEFAULT 'chat',
  status TEXT DEFAULT 'floating',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  source TEXT NOT NULL,
  a_share_contact INTEGER DEFAULT 0,
  b_share_contact INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_active ON users(last_active DESC);
CREATE INDEX IF NOT EXISTS idx_users_shake ON users(last_shake DESC);
CREATE INDEX IF NOT EXISTS idx_bottles_status ON bottles(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_users ON rooms(user_a, user_b);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, created_at ASC);
