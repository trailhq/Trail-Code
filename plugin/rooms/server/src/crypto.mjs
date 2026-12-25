// End-to-end encryption for room messages: AES-256-GCM with a key that lives
// only in the invite. The relay stores and forwards ciphertext it can't read.

// node:crypto's webcrypto works on Node 18+, unlike the global `crypto` (19+).
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, webcrypto } from "node:crypto";

const { subtle } = webcrypto;

export function newKey() {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

async function importKey(key) {
  const raw = Buffer.from(key, "base64url");
  if (raw.length !== 32) throw new Error("room key must be 32 bytes");
  return subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// `context` (the room id) is bound as AES-GCM additional data, so ciphertext
// from one room can't be replayed into another.
export async function encrypt(key, message, context = "") {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(message));
  const params = { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) };
  const cipher = new Uint8Array(await subtle.encrypt(params, await importKey(key), plain));
  return Buffer.concat([iv, cipher]).toString("base64url");
}

export async function decrypt(key, payload, context = "") {
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.length < 13) throw new Error("ciphertext too short");
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(context) },
    await importKey(key),
    bytes.subarray(12),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

// ---- Private rooms: each device's key pair, and a room key wrapped for it ----
//
// A private room has a key of its own (newKey), which only its members'
// devices hold. To hand it to a device without the relay reading it, each
// device has an X25519 key pair, kept beside its member secret. A room key
// is wrapped for one device: a fresh X25519 pair is made for the wrap, its
// shared secret with the device's public key is run through HKDF-SHA256,
// and the room key is sealed with AES-256-GCM under the result. `info`
// names the coffeehouse, room, key epoch and device, and is bound into both
// the HKDF and the seal, so a wrapped key can't be moved to another room or
// device. node:crypto has all of it from Node 16, below the plugin's 18.

const X25519 = { kty: "OKP", crv: "X25519" };
const publicKeyOf = (pub) => createPublicKey({ key: { ...X25519, x: pub }, format: "jwk" });

// { pub, priv }: the raw 32-byte keys, base64url, as JWK carries them.
export function newKeyPair() {
  const { privateKey } = generateKeyPairSync("x25519");
  const { x, d } = privateKey.export({ format: "jwk" });
  return { pub: x, priv: d };
}

export function isKeyPair(kp) {
  if (!kp || typeof kp.pub !== "string" || typeof kp.priv !== "string") return false;
  return Buffer.from(kp.pub, "base64url").length === 32 && Buffer.from(kp.priv, "base64url").length === 32;
}

// A public key's id: short enough to send often, long enough not to collide.
export function keyId(pub) {
  return createHash("sha256").update(Buffer.from(pub, "base64url")).digest("base64url").slice(0, 22);
}

function wrapKeyFor(shared, info) {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.alloc(0), Buffer.from(info), 32));
}

// The room key (base64url, 32 bytes) wrapped for the device whose public
// key is `pub`: ephemeral public key (32) | IV (12) | sealed key and tag (48).
export function wrapKey(roomKey, pub, info) {
  const raw = Buffer.from(roomKey, "base64url");
  if (raw.length !== 32) throw new Error("room key must be 32 bytes");
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const shared = diffieHellman({ privateKey, publicKey: publicKeyOf(pub) });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", wrapKeyFor(shared, info), iv);
  cipher.setAAD(Buffer.from(info));
  const sealed = Buffer.concat([cipher.update(raw), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url"), iv, sealed]).toString("base64url");
}

// The room key from a box wrapped for this device's key pair. Throws when it
// wasn't wrapped for it, or was changed on the way.
export function unwrapKey(box, keyPair, info) {
  const bytes = Buffer.from(box, "base64url");
  if (bytes.length !== 32 + 12 + 32 + 16) throw new Error("a wrapped key is 92 bytes");
  const privateKey = createPrivateKey({ key: { ...X25519, x: keyPair.pub, d: keyPair.priv }, format: "jwk" });
  const shared = diffieHellman({ privateKey, publicKey: publicKeyOf(bytes.subarray(0, 32).toString("base64url")) });
  const decipher = createDecipheriv("aes-256-gcm", wrapKeyFor(shared, info), bytes.subarray(32, 44), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(info));
  decipher.setAuthTag(bytes.subarray(76));
  return Buffer.concat([decipher.update(bytes.subarray(44, 76)), decipher.final()]).toString("base64url");
}
