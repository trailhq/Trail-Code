// Signs passes the way an app that knows who people are would: a compact JWS
// made with node:crypto, so the relay is tested against another
// implementation than its own.

import { generateKeyPairSync, sign } from "node:crypto";

export function issuer(kid = "k1") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x;
  return { kid, privateKey, x, setting: `${kid}:${x}` };
}

export const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

export function signPass(from, claims, header = {}) {
  const signed = `${b64({ alg: "EdDSA", typ: "share-pass+jwt", kid: from.kid, ...header })}.${b64(claims)}`;
  return `${signed}.${sign(null, Buffer.from(signed), from.privateKey).toString("base64url")}`;
}
