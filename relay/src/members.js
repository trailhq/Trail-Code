// Giving a name back to the room when its holder leaves. Pure, so it can be
// tested without a Durable Object.

// Decides what leaving does, for the member secret that asks.
//   row:    the member row for the name ({ secret_hash, github_id }), or null
//   device: the signed-in device row for the leaving secret ({ github_id }),
//           or null
//   otherDevices: how many other devices the name's account signed in from
// Only the name's own holder can give it up: its secret for an unsigned
// name, one of its account's devices for a signed-in one. A signed-in name
// stays with the account while another of its devices still uses it.
// Returns { ok: true, freeName, dropDevice } or { ok: false, status, reason }.
export function leave({ row, secretHash, device, otherDevices = 0 }, safeEqual) {
  if (!row) return { ok: true, freeName: false, dropDevice: false };
  if (row.github_id == null) {
    if (!safeEqual(row.secret_hash, secretHash)) return { ok: false, status: 409, reason: "this name belongs to another member" };
    return { ok: true, freeName: true, dropDevice: false };
  }
  const accountDevice = device?.github_id === row.github_id || safeEqual(row.secret_hash, secretHash);
  if (!accountDevice) return { ok: false, status: 409, reason: "this name belongs to another member" };
  return { ok: true, freeName: otherDevices === 0, dropDevice: true };
}
