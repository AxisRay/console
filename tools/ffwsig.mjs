// UPD-27 for update files: a bundled .ffw checked as Console's installer checks it (core/src/ffw.rs, UPD-21): the
// release key's minisign signature over its manifest (the zip's `manifest.minisig`), and every file the manifest
// lists present with its SHA-256. tools/check-bundle.mjs runs it on the standard release and each flavour's (UPD-37),
// so a release build can't bundle a local, unsigned file (the bundler's default for Ferrite XL is
// ../ferrite/target/ferrite-xl-tx.ffw, unsigned).
import { createHash, createPublicKey, verify } from "node:crypto";

/** Ferrite's key from a minisign public key's base64 ("Ed", key id (8), Ed25519 key (32)). */
export function publicKey(b64) {
  const pk = Buffer.from(b64, "base64");
  const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pk.subarray(10)]), format: "der", type: "spki" });
  return { id: pk.subarray(2, 10), key };
}

/** A minisign signature of `data`, checked against `pub` (publicKey's): its trusted comment, or why it doesn't verify. */
export function checkSig(data, minisig, pub) {
  const lines = minisig.split(/\r?\n/);
  const sig = Buffer.from(lines[1] ?? "", "base64"); // algorithm (2), key id (8), signature (64)
  const trusted = (lines[2] ?? "").replace(/^trusted comment: /, "");
  const global = Buffer.from(lines[3] ?? "", "base64");
  if (sig.length !== 74 || global.length !== 64 || !lines[2]?.startsWith("trusted comment: ")) return { error: "not a minisign signature" };
  if (!sig.subarray(2, 10).equals(pub.id)) return { error: "signed with another key" };
  const alg = sig.subarray(0, 2).toString("latin1");
  const msg = alg === "ED" ? createHash("blake2b512").update(data).digest() : data;
  if (!verify(null, msg, pub.key, sig.subarray(10))) return { error: "the signature doesn't match the file" };
  if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, "utf8")]), pub.key, global)) return { error: "the trusted comment was changed" };
  return { trusted };
}

/** A .ffw's entries by name (a zip whose entries are all stored, tools/ffw.py), from its central directory. */
export function zipEntries(z) {
  let end = -1;
  for (let i = z.length - 22; i >= Math.max(0, z.length - 22 - 0xffff); i--)
    if (z.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error("not a zip");
  const out = new Map();
  let p = z.readUInt32LE(end + 16);
  for (let n = z.readUInt16LE(end + 10); n > 0; n--) {
    if (z.readUInt32LE(p) !== 0x02014b50) throw new Error("a damaged zip directory");
    const method = z.readUInt16LE(p + 10);
    const size = z.readUInt32LE(p + 20);
    const nameLen = z.readUInt16LE(p + 28);
    const name = z.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const local = z.readUInt32LE(p + 42);
    if (method !== 0) throw new Error(`${name}: compressed (an update file stores every entry)`);
    const at = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28);
    out.set(name, z.subarray(at, at + size));
    p += 46 + nameLen + z.readUInt16LE(p + 30) + z.readUInt16LE(p + 32);
  }
  return out;
}

/**
 * The update file `data` checked: signed with `pub`, and every file its manifest lists there with its SHA-256.
 * { manifest, trusted } when it holds, else { error }.
 */
export function checkFfw(data, pub) {
  let entries;
  try {
    entries = zipEntries(Buffer.from(data));
  } catch (e) {
    return { error: e.message };
  }
  const raw = entries.get("manifest.json");
  if (!raw) return { error: "no manifest.json" };
  const sig = entries.get("manifest.minisig");
  if (!sig) return { error: "not signed (no manifest.minisig): a local build, not the CI release's file" };
  const r = checkSig(raw, sig.toString("utf8"), pub);
  if (r.error) return { error: `manifest: ${r.error}` };
  let manifest;
  try {
    manifest = JSON.parse(raw.toString("utf8"));
  } catch {
    return { error: "manifest.json isn't JSON" };
  }
  for (const f of manifest.files ?? []) {
    const b = entries.get(f.file);
    if (!b) return { error: `${f.file}: listed but not in the file` };
    if (createHash("sha256").update(b).digest("hex") !== f.sha256) return { error: `${f.file}: not the file the manifest lists` };
  }
  return { manifest, trusted: r.trusted };
}
