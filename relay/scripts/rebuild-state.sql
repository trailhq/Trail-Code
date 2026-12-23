-- Rebuilds the installs kept from events (migrations/0004_state.sql), to fix
-- a mistake in them or fill a column added later: empties the table, then
-- stores every event again in its first order, so the triggers run over each
-- once.
-- The events themselves come out as they were. Run against a copy first
-- (D1 keeps a point-in-time history to go back to):
--   npx wrangler d1 execute <database> --remote --file scripts/rebuild-state.sql
CREATE TABLE events_replay AS SELECT rowid AS seq, * FROM events;
DELETE FROM events;
DELETE FROM installs;
INSERT INTO events (event, install_id, event_timestamp, event_timezone, received_timestamp, arrived_as, sent_by, agent, from_version, to_version, house_id, house_visibility, room_id, room_visibility, detail, num_members, num_users, num_members_active, num_users_active, room_messages, server_version, plugin_version)
SELECT event, install_id, event_timestamp, event_timezone, received_timestamp, arrived_as, sent_by, agent, from_version, to_version, house_id, house_visibility, room_id, room_visibility, detail, num_members, num_users, num_members_active, num_users_active, room_messages, server_version, plugin_version
FROM events_replay ORDER BY seq;
DROP TABLE events_replay;
