-- Who was in the room when an event happened in it: counts only, never
-- names or ids (see src/room-counts.js), on room_joined and message_sent,
-- which name their room. Not on house_created or room_created (one person,
-- nothing said yet), nor on the guide's events (which room the pane showed
-- isn't known, so null rather than a guess), nor on an install's own events.
-- num_members and num_members_active are names, people and
-- their agents; num_users and num_users_active are installs, so an agent on
-- its person's machine is the same user. Active: had a turn in the last 10
-- minutes. The person acting is counted, active too, so anyone else there is
-- n - 1. room_messages: the messages the room had before the event (for a
-- send, before that message). A count the relay couldn't read is null.
-- Additive: older code never reads or writes them.
ALTER TABLE events ADD COLUMN num_members INTEGER;
ALTER TABLE events ADD COLUMN num_users INTEGER;
ALTER TABLE events ADD COLUMN num_members_active INTEGER;
ALTER TABLE events ADD COLUMN num_users_active INTEGER;
ALTER TABLE events ADD COLUMN room_messages INTEGER;
