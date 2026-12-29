-- Which code made each event (see src/index.js, installEvent):
-- server_version is the local server that sent it, the connection's version,
-- which that process reads once as it starts; plugin_version is the plugin's
-- files its session runs on, which a reload can move on while the server
-- stays. Plugins from before plugin_version send none, and it stays null.
-- Additive: older code never reads or writes them.
ALTER TABLE events ADD COLUMN server_version TEXT;
ALTER TABLE events ADD COLUMN plugin_version TEXT;
-- The past rows that know their local server: plugin_installed and
-- plugin_updated are recorded only when a connection says the version its
-- server runs, so their to_version is it. Every other past row stays null:
-- an install can run several versions at once, so none is guessed.
UPDATE events SET server_version = to_version
WHERE event IN ('plugin_installed', 'plugin_updated') AND to_version IS NOT NULL;
