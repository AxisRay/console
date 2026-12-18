// tools/ffwsig.mjs (check-bundle's update-file check, UPD-21, UPD-27, UPD-37): Ferrite's own packer's files
// (core/tests/fixtures/ffw/make-v2.py), signed with test_ffw's throwaway key and unsigned, and damaged copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error: a plain .mjs tool, no types
import { checkFfw, publicKey, zipEntries } from "../../tools/ffwsig.mjs";

const fixture = (name: string) => readFileSync(new URL(`../../core/tests/fixtures/ffw/${name}`, import.meta.url));
const testKey = publicKey(fixture("v2.pub").toString("utf8").split(/\r?\n/)[1]);
const releaseKey = publicKey(/FERRITE_PUBLIC_KEY: &str = "([A-Za-z0-9+/=]+)"/.exec(readFileSync(new URL("../../core/src/signature.rs", import.meta.url), "utf8"))![1]);

/** A copy of v2.ffw with one byte of entry `name` flipped. */
function damaged(name: string): Buffer {
  const z = Buffer.from(fixture("v2.ffw"));
  const e = zipEntries(z).get(name)!;
  z[e.byteOffset - z.byteOffset + Math.floor(e.length / 2)] ^= 0xff;
  return z;
}

test("ffwsig: a signed file, its key: the manifest and the trusted comment", () => {
  const r = checkFfw(fixture("v2.ffw"), testKey);
  assert.equal(r.error, undefined);
  assert.equal(r.manifest.format, "ferrite-update-2");
  assert.equal(typeof r.trusted, "string");
});

test("ffwsig: an unsigned file (a local build) is refused", () => {
  assert.match(checkFfw(fixture("v2-unsigned.ffw"), testKey).error, /not signed/);
});

test("ffwsig: a file signed with another key than the release's is refused", () => {
  assert.match(checkFfw(fixture("v2.ffw"), releaseKey).error, /another key/);
});

test("ffwsig: a changed file inside is refused by its hash, a changed manifest by the signature", () => {
  assert.match(checkFfw(damaged("firmware/rt950.btf"), testKey).error, /firmware\/rt950\.btf: not the file the manifest lists/);
  assert.match(checkFfw(damaged("manifest.json"), testKey).error, /manifest: /);
});

test("ffwsig: not an update file", () => {
  assert.match(checkFfw(Buffer.from("not a zip at all, just some text long enough"), testKey).error, /not a zip/);
});
