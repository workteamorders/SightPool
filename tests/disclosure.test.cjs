require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { encryptPackage, decryptPackage, parseEnvelope, NO_VIEW_KEY_BANNER, KDF, passwordProblem } = require("../src/lib/disclosure.ts");
const { buildPackage, packageToJson } = require("../src/lib/report.ts");

const recs = [
  { date: "2026-11-22T10:00:00.000Z", kind: "shield", amount: "20.00", fee: "0.00", publicHash: "mock-0xabc", commitment: "mock-c-1", counterparty: "", label: "mock" },
];
const meta = { generatedAt: "2026-11-22T12:00:00.000Z", product: "Test", account: null, period: { from: null, to: null } };

test("the banner says there is no view key", () => {
  assert.match(NO_VIEW_KEY_BANNER, /does not offer a view-only key/);
});

test("encrypt → decrypt round trip, with recorded parameters", async () => {
  const plain = packageToJson(await buildPackage(recs, meta));
  const env = await encryptPackage(plain, "correct horse battery", "application/json");
  assert.equal(env.kdf.iterations, KDF.iterations);
  assert.equal(env.kdf.hash, "SHA-256");
  assert.equal(env.cipher.name, "AES-GCM");
  assert.ok(!JSON.stringify(env).includes("mock-0xabc"), "ciphertext hides content");
  const parsed = parseEnvelope(JSON.stringify(env));
  assert.ok(parsed);
  assert.equal(await decryptPackage(parsed, "correct horse battery"), plain);
});

test("wrong password and tampering fail cleanly", async () => {
  const env = await encryptPackage("hello world", "correct horse battery", "text/csv");
  await assert.rejects(decryptPackage(env, "wrong password!!"), /Wrong password/);
  const bad = { ...env, ciphertext: env.ciphertext.slice(0, -4) + "AAAA" };
  await assert.rejects(decryptPackage(bad, "correct horse battery"), /Wrong password/);
  await assert.rejects(decryptPackage({ ...env, kdf: { ...env.kdf, iterations: 10 } }, "x"), /Unsupported/);
});

test("weak passwords are refused before encryption", async () => {
  assert.ok(passwordProblem("short"));
  assert.equal(passwordProblem("twelve chars"), null);
  await assert.rejects(encryptPackage("x", "short", "text/csv"));
  assert.equal(parseEnvelope("not json"), null);
  assert.equal(parseEnvelope(JSON.stringify({ kind: "other" })), null);
});
