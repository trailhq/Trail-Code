// Private rooms' keys, as the relay keeps them: blobs it can't open.
//
// Each member's device publishes its public key, sealed by the client with
// the coffeehouse key (which the relay never holds) and bound to the
// member's name, so the relay can neither read nor forge one. A private
// room's key is wrapped by a member's client for each device of each member
// it adds, and stored here until that device connects. The relay only checks
// that a wrapped key is for a device of the member it is meant for.
//
// Kept apart from the Durable Object so the rules can be read in one place.

// Schema 10's tables. member_keys: one public key per device (member
// secret), under the name skeleton it connects as. room_keys: a private
// room's key, wrapped for one device, per key epoch (0 until keys change).
export function createKeyTables(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS member_keys (
    secret_hash TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kid TEXT NOT NULL,
    pub TEXT NOT NULL,
    at INTEGER NOT NULL
  )`);
  sql.exec(`CREATE INDEX IF NOT EXISTS member_keys_name ON member_keys (name)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS room_keys (
    rid TEXT NOT NULL,
    epoch INTEGER NOT NULL,
    secret_hash TEXT NOT NULL,
    kid TEXT NOT NULL,
    box TEXT NOT NULL,
    added_by TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (rid, epoch, secret_hash)
  )`);
}

// A device's public key, as it sent it on connecting. A new key for the
// same device takes the old one's place (a reinstall makes a new pair).
export function publishKey(sql, { secretHash, skeleton, kid, pub, now }) {
  sql.exec(
    `INSERT INTO member_keys (secret_hash, name, kid, pub, at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (secret_hash) DO UPDATE SET name = excluded.name, kid = excluded.kid, pub = excluded.pub, at = excluded.at`,
    secretHash,
    skeleton,
    kid,
    pub,
    now,
  );
}

// A member's devices' public keys, sealed: [{ kid, pub }], one per key id.
export function keysOf(sql, skeleton) {
  const seen = new Set();
  const keys = [];
  for (const r of sql.exec(`SELECT kid, pub FROM member_keys WHERE name = ? ORDER BY at DESC`, skeleton).toArray()) {
    if (seen.has(r.kid)) continue;
    seen.add(r.kid);
    keys.push({ kid: r.kid, pub: r.pub });
  }
  return keys;
}

export function hasKey(sql, secretHash) {
  return sql.exec(`SELECT 1 FROM member_keys WHERE secret_hash = ?`, secretHash).toArray().length > 0;
}

// Stores a room's key wrapped for a member's devices. Each { kid, box } is
// kept for every device of that member whose key has that id, and for no
// one else: a box for a key id the member doesn't have is dropped, so one
// member can't place a box under another's device. Returns how many devices
// got one.
export function storeWrapped(sql, { rid, epoch, skeleton, keys, by, now }) {
  let stored = 0;
  for (const { kid, box } of keys) {
    for (const d of sql.exec(`SELECT secret_hash FROM member_keys WHERE name = ? AND kid = ?`, skeleton, kid).toArray()) {
      sql.exec(
        `INSERT OR REPLACE INTO room_keys (rid, epoch, secret_hash, kid, box, added_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        rid,
        epoch,
        d.secret_hash,
        kid,
        box,
        by,
        now,
      );
      stored++;
    }
  }
  return stored;
}

// The room's key wrapped for this device, or null.
export function wrappedFor(sql, rid, epoch, secretHash) {
  if (!secretHash) return null;
  return sql.exec(`SELECT box FROM room_keys WHERE rid = ? AND epoch = ? AND secret_hash = ?`, rid, epoch, secretHash).toArray()[0]?.box ?? null;
}

// A device that left: its public key and every room key wrapped for it.
export function dropDevice(sql, secretHash) {
  sql.exec(`DELETE FROM room_keys WHERE secret_hash = ?`, secretHash);
  sql.exec(`DELETE FROM member_keys WHERE secret_hash = ?`, secretHash);
}

// A name given back or removed: every device under it.
export function dropName(sql, skeleton) {
  sql.exec(`DELETE FROM room_keys WHERE secret_hash IN (SELECT secret_hash FROM member_keys WHERE name = ?)`, skeleton);
  sql.exec(`DELETE FROM member_keys WHERE name = ?`, skeleton);
}

// A member out of one room: the room's keys wrapped for their devices.
export function dropFromRoom(sql, rid, skeleton) {
  sql.exec(`DELETE FROM room_keys WHERE rid = ? AND secret_hash IN (SELECT secret_hash FROM member_keys WHERE name = ?)`, rid, skeleton);
}
