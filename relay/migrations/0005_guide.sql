-- The guide's events (How to use in the room pane) go in events, as the P0
-- events do: guide_banner_shown, guide_banner_closed, guide_open and
-- guide_nudge_click (see src/protocol.js, GUIDE_EVENTS). Each keeps one word
-- of its own here: guide_open how it was opened (banner or button),
-- guide_nudge_click which Try it (hello, onboarding, reviews, incident, help
-- or general). Additive: older code never reads or writes it.
ALTER TABLE events ADD COLUMN detail TEXT;
