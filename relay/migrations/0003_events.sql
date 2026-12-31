-- P0 usage events (see src/metrics.js): install_init, plugin_installed,
-- plugin_updated, house_created, room_joined, room_created and message_sent.
-- An install is one Coffeehouse folder on one machine, so every agent and
-- name there is one install. Its id is a hash the plugin made for this relay
-- alone: it can't be matched with another relay's, or traced back to the
-- machine. Dates (D0, D1) are never stored: a report works them out from
-- event_timestamp and event_timezone. No user either: linking a person to
-- their installs will be a table of its own, which covers past events too.
CREATE TABLE IF NOT EXISTS events (
  event TEXT NOT NULL,               -- one of the seven P0 events
  install_id TEXT NOT NULL,          -- "1." and 22 characters, from the plugin
  event_timestamp TEXT NOT NULL,     -- ISO 8601 in UTC; install_init's is only the day the install was made (YYYY-MM-DD, on its own calendar), never a time
  event_timezone TEXT,               -- a time zone name, e.g. America/Los_Angeles
  received_timestamp TEXT NOT NULL,  -- ISO 8601 in UTC, by the relay's clock
  arrived_as TEXT,                   -- install_init: new (its first connection claimed a name new to the coffeehouse) or member (a name already in it: someone from before install ids, one of theirs on another device, or someone whose joining went uncounted)
  sent_by TEXT,                      -- message_sent: person (with their yes) or automatic
  agent TEXT,                        -- claude-code, codex, grok or other. plugin_installed: the agent new to the install; plugin_updated from before install ids: the agent it was first seen on; message_sent: the agent it was sent from
  from_version TEXT,                 -- plugin_updated: the version it ran before; none for a member's install updating from a plugin from before install ids
  to_version TEXT,                   -- plugin_updated: the version it runs now; plugin_installed: the first it was seen on
  house_id TEXT,                     -- the coffeehouse, as the seat counts' hash of its id
  house_visibility TEXT,             -- public or private
  room_id TEXT,                      -- main, or a hash of the coffeehouse's and the room's ids
  room_visibility TEXT               -- public or private
);
-- Each is kept once, however often it is told: an install; an agent on it;
-- a version it updated to; a coffeehouse; an install joining a room; a room.
CREATE UNIQUE INDEX IF NOT EXISTS events_one_install ON events (install_id) WHERE event = 'install_init';
CREATE UNIQUE INDEX IF NOT EXISTS events_one_agent ON events (install_id, agent) WHERE event = 'plugin_installed';
CREATE UNIQUE INDEX IF NOT EXISTS events_one_update ON events (install_id, to_version) WHERE event = 'plugin_updated';
CREATE UNIQUE INDEX IF NOT EXISTS events_one_house ON events (house_id) WHERE event = 'house_created';
CREATE UNIQUE INDEX IF NOT EXISTS events_one_join ON events (install_id, house_id, room_id) WHERE event = 'room_joined';
CREATE UNIQUE INDEX IF NOT EXISTS events_one_room ON events (house_id, room_id) WHERE event = 'room_created';
CREATE INDEX IF NOT EXISTS events_by_time ON events (event, event_timestamp);
