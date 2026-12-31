-- Usage counts the relay keeps when a deployment binds METRICS (see
-- src/metrics.js). Never content, names or room ids: rooms and seats are
-- stored as salted hashes, so a row can't be traced back to a room.

-- One row per seat (a name in a room) per UTC day it connected or sent.
CREATE TABLE IF NOT EXISTS seat_days (
  day TEXT NOT NULL,          -- YYYY-MM-DD, UTC
  room TEXT NOT NULL,         -- hash of the room id
  seat TEXT NOT NULL,         -- hash of the room id and the name's skeleton
  messages INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, room, seat)
);
CREATE INDEX IF NOT EXISTS seat_days_seat ON seat_days (seat, day);

-- Per-room daily events the seats can't show.
CREATE TABLE IF NOT EXISTS room_days (
  day TEXT NOT NULL,
  room TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT 0,      -- 1 on the day the room was made
  badge_views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, room)
);
