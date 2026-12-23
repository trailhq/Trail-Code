-- Time to first pull request (see src/metrics.js, prOpened): how many minutes
-- a Claude Code session ran, from its first prompt, before it opened its first
-- pull request, and whether it was in a room then. No room, seat, person,
-- repo or pull request is stored: only the day, the flag, the minutes and how
-- many sessions that day had both.

CREATE TABLE IF NOT EXISTS pr_days (
  day TEXT NOT NULL,          -- YYYY-MM-DD, UTC, the day the request reached the relay
  in_room INTEGER NOT NULL,   -- 1 when the session was in a room as it opened the PR, else 0
  minutes INTEGER NOT NULL,   -- whole minutes from the session's first prompt to the PR, capped at a week
  prs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, in_room, minutes)
);
