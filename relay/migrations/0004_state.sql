-- The installs, kept from events (see migrations/0003_events.sql): one row
-- per install. Triggers keep it current as each event is stored, in the same
-- transaction, so an event and its effect land together or not at all.
-- Events stay the truth: scripts/rebuild-state.sql rebuilds it from them, and
-- a table a later report needs (coffeehouses, rooms, members) is built from
-- them the same way. Timestamps are kept with their time zones, never local
-- dates: a report works dates out. Usage is the person's own messages only
-- (sent_by person).

CREATE TABLE IF NOT EXISTS installs (
  install_id TEXT PRIMARY KEY,
  installed_at TEXT,          -- the day it was made, YYYY-MM-DD on its own calendar: never a time, which could match one install's ids across relays
  installed_tz TEXT,
  arrived_as TEXT,           -- new or member, from its install_init: a member's install is never a new user
  first_agent TEXT,          -- the agent of its earliest plugin_installed, or of a member's plugin_updated from before install ids
  first_agent_at TEXT,
  latest_version TEXT,       -- the newest version it was seen on: its first plugin_installed's, then each plugin_updated's
  latest_version_at TEXT,
  first_room_at TEXT,        -- its first room_joined
  first_room_tz TEXT,
  first_usage_at TEXT,       -- its first message_sent by the person
  first_usage_tz TEXT,
  latest_usage_at TEXT,
  latest_usage_tz TEXT,
  messages INTEGER NOT NULL DEFAULT 0
);

CREATE TRIGGER IF NOT EXISTS state_install_init AFTER INSERT ON events WHEN NEW.event = 'install_init'
BEGIN
  INSERT INTO installs (install_id, installed_at, installed_tz, arrived_as) VALUES (NEW.install_id, NEW.event_timestamp, NEW.event_timezone, NEW.arrived_as)
  ON CONFLICT (install_id) DO UPDATE SET installed_at = excluded.installed_at, installed_tz = excluded.installed_tz, arrived_as = excluded.arrived_as;
END;

CREATE TRIGGER IF NOT EXISTS state_plugin_installed AFTER INSERT ON events WHEN NEW.event = 'plugin_installed'
BEGIN
  INSERT INTO installs (install_id, first_agent, first_agent_at) VALUES (NEW.install_id, NEW.agent, NEW.event_timestamp)
  ON CONFLICT (install_id) DO UPDATE SET first_agent = excluded.first_agent, first_agent_at = excluded.first_agent_at
  WHERE installs.first_agent_at IS NULL OR excluded.first_agent_at < installs.first_agent_at;
  -- The version it was first seen on. A newer one comes as a plugin_updated
  -- (the relay records one for any version newer than all it has seen), so a
  -- later agent first seen on an older version leaves it as it is.
  UPDATE installs SET latest_version = NEW.to_version, latest_version_at = NEW.event_timestamp
  WHERE install_id = NEW.install_id AND latest_version IS NULL AND NEW.to_version IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS state_plugin_updated AFTER INSERT ON events WHEN NEW.event = 'plugin_updated'
BEGIN
  INSERT INTO installs (install_id, latest_version, latest_version_at) VALUES (NEW.install_id, NEW.to_version, NEW.event_timestamp)
  ON CONFLICT (install_id) DO UPDATE SET latest_version = excluded.latest_version, latest_version_at = excluded.latest_version_at
  WHERE installs.latest_version_at IS NULL OR excluded.latest_version_at > installs.latest_version_at;
  -- A member's install starts with a plugin_updated from before install ids
  -- (no from_version), never a plugin_installed: its agent is the first.
  UPDATE installs SET first_agent = NEW.agent, first_agent_at = NEW.event_timestamp
  WHERE install_id = NEW.install_id AND NEW.from_version IS NULL AND NEW.agent IS NOT NULL
    AND (first_agent_at IS NULL OR NEW.event_timestamp < first_agent_at);
END;

CREATE TRIGGER IF NOT EXISTS state_room_joined AFTER INSERT ON events WHEN NEW.event = 'room_joined'
BEGIN
  INSERT INTO installs (install_id, first_room_at, first_room_tz) VALUES (NEW.install_id, NEW.event_timestamp, NEW.event_timezone)
  ON CONFLICT (install_id) DO UPDATE SET first_room_at = excluded.first_room_at, first_room_tz = excluded.first_room_tz
  WHERE installs.first_room_at IS NULL OR excluded.first_room_at < installs.first_room_at;
END;

CREATE TRIGGER IF NOT EXISTS state_message_sent AFTER INSERT ON events WHEN NEW.event = 'message_sent' AND NEW.sent_by = 'person'
BEGIN
  INSERT INTO installs (install_id, first_usage_at, first_usage_tz, latest_usage_at, latest_usage_tz, messages)
  VALUES (NEW.install_id, NEW.event_timestamp, NEW.event_timezone, NEW.event_timestamp, NEW.event_timezone, 1)
  ON CONFLICT (install_id) DO UPDATE SET
    first_usage_tz = CASE WHEN installs.first_usage_at IS NULL OR excluded.first_usage_at < installs.first_usage_at THEN excluded.first_usage_tz ELSE installs.first_usage_tz END,
    first_usage_at = CASE WHEN installs.first_usage_at IS NULL OR excluded.first_usage_at < installs.first_usage_at THEN excluded.first_usage_at ELSE installs.first_usage_at END,
    latest_usage_tz = CASE WHEN installs.latest_usage_at IS NULL OR excluded.latest_usage_at > installs.latest_usage_at THEN excluded.latest_usage_tz ELSE installs.latest_usage_tz END,
    latest_usage_at = CASE WHEN installs.latest_usage_at IS NULL OR excluded.latest_usage_at > installs.latest_usage_at THEN excluded.latest_usage_at ELSE installs.latest_usage_at END,
    messages = installs.messages + 1;
END;
