require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { NO_VIEW_KEY_BANNER } = require("../src/lib/disclosure.ts");
const R = require("../src/lib/report.ts");

const recs = [
  { date: "2026-11-22T10:00:00.000Z", kind: "shield", amount: "20.00", fee: "0.00", publicHash: "mock-0xabc", commitment: "mock-c-1", counterparty: "", label: "mock" },
  { date: "2026-11-22T11:00:00.000Z", kind: "transfer", amount: "5.00", fee: "0.5175", publicHash: "mock-0xdef", commitment: "mock-c-2", counterparty: "mock-shielded:" + "a".repeat(40), label: "mock" },
  { date: "2026-11-23T09:30:00.000Z", kind: "unshield", amount: "1000.5", fee: "0.55", publicHash: "mock-0x123", commitment: "", counterparty: "0x1111111111111111111111111111111111111111", label: "mock" },
];
const ACCOUNT = "0x1111111111111111111111111111111111111111";
const meta = { generatedAt: "2026-11-24T12:00:00.000Z", product: "Test", account: ACCOUNT, period: { from: null, to: null } };
const clone = (x) => JSON.parse(JSON.stringify(x));

test("amounts: plain decimals only, bigint sums, no float", () => {
  assert.equal(R.unitsOf("20.00"), 20_000_000n);
  assert.equal(R.unitsOf("0.5175"), 517_500n);
  assert.equal(R.unitsOf("1,000.50"), 1_000_500_000n, "first-version files had thousands commas");
  for (const bad of ["", "abc", "1.2.3", "-1", "1e3", "0.1234567", "1,00", " "]) assert.equal(R.unitsOf(bad), null, bad);
  const s = R.summarize(recs);
  assert.equal(s.count, 3);
  assert.deepEqual(s.byKind.shield, { count: 1, amount: "20.00", fee: "0.00" });
  assert.deepEqual(s.byKind.unshield, { count: 1, amount: "1000.50", fee: "0.55" });
  assert.equal(s.feesTotal, "1.0675", "0.5175 + 0.55 exactly");
  assert.equal(s.firstDate, recs[0].date);
  assert.equal(s.lastDate, recs[2].date);
  /* 0.1 + 0.2 is the float trap: here it is exact */
  const t = R.summarize([
    { date: "2026-01-01T00:00:00.000Z", kind: "transfer", amount: "1.00", fee: "0.1", label: "mock" },
    { date: "2026-01-01T00:00:01.000Z", kind: "transfer", amount: "1.00", fee: "0.2", label: "mock" },
  ]);
  assert.equal(t.feesTotal, "0.30");
});

test("fingerprint is stable, 64 hex, and changes with any field, the account or the period", async () => {
  const base = { account: ACCOUNT, period: { from: null, to: null }, records: recs };
  const a = await R.fingerprintOf(base);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(await R.fingerprintOf(clone(base)), a);
  for (const f of ["date", "kind", "amount", "fee", "publicHash", "commitment", "counterparty", "label"]) {
    const c = clone(base);
    c.records[1][f] = c.records[1][f] + "x";
    assert.notEqual(await R.fingerprintOf(c), a, f);
  }
  assert.notEqual(await R.fingerprintOf({ ...base, account: null }), a);
  assert.notEqual(await R.fingerprintOf({ ...base, period: { from: "2026-11-22T00:00:00.000Z", to: null } }), a);
  assert.notEqual(await R.fingerprintOf({ ...base, records: [...recs].reverse() }), a, "order matters");
  /* A field that moves text into the next field must not collide */
  const x = clone(base);
  x.records[0].counterparty = "mock";
  x.records[0].commitment = "c-1";
  const y = clone(base);
  y.records[0].commitment = "mock-c-1";
  assert.notEqual(await R.fingerprintOf(x), await R.fingerprintOf(y));
  assert.equal(R.groupFingerprint(a).split(" ").length, 8);
  assert.equal(R.normalizeFingerprint(R.groupFingerprint(a).toUpperCase()), a);
});

test("package builds with notice, label, summary and fingerprint", async () => {
  const p = await R.buildPackage(recs, meta);
  assert.equal(p.v, 2);
  assert.equal(p.label, "mock");
  assert.equal(p.notice, NO_VIEW_KEY_BANNER);
  assert.equal(p.fingerprint.value, await R.fingerprintOf({ account: ACCOUNT, period: meta.period, records: recs }));
  assert.ok(!/view.?key"\s*:/i.test(R.packageToJson(p)), "no field named like a view key");
  assert.deepEqual(Object.keys(p), ["kind", "v", "label", "product", "generatedAt", "account", "period", "notice", "summary", "fingerprint", "records"]);
});

test("CSV: notice, header lines, derived columns, formulas neutralised, plain numbers", async () => {
  const bad = clone(recs);
  bad[1].counterparty = '=HYPERLINK("x")';
  const p = await R.buildPackage(bad, meta);
  const csv = R.packageToCsv(p);
  assert.ok(csv.includes(NO_VIEW_KEY_BANNER));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes(`# fingerprint (SHA-256, covers account, period and records): ${p.fingerprint.value}`));
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 5 + 1 + 3);
  assert.equal(lines[5], R.CSV_COLUMNS.join(","));
  assert.ok(lines[8].includes('"1000.5"') && !lines[8].includes("1,000"), "no thousands separators");
  assert.ok(lines[8].includes('"out-of-pool"') && lines[8].includes('"yes"'), "payout to the account's own address is flagged");
  assert.ok(lines[6].includes('"into-pool"'));
});

test("check: a fresh JSON package is consistent, with the one honest warning", async () => {
  const p = await R.buildPackage(recs, meta);
  const r = await R.checkText(R.packageToJson(p));
  assert.equal(r.format, "json-v2");
  assert.equal(r.overall, "consistent");
  const by = Object.fromEntries(r.checks.map((c) => [c.id, c.status]));
  assert.equal(by.fingerprint, "ok");
  assert.equal(by.summary, "ok");
  assert.equal(by.label, "info");
  assert.equal(by.expected, "warn", "not compared with a sender's fingerprint is a warning, never a pass");
  assert.equal(by.chain, "info");
  assert.equal(r.data.fingerprint, p.fingerprint.value);
});

test("check: the sender's fingerprint, right and wrong, in any spacing and case", async () => {
  const p = await R.buildPackage(recs, meta);
  const json = R.packageToJson(p);
  const ok = await R.checkText(json, { expected: R.groupFingerprint(p.fingerprint.value).toUpperCase() });
  assert.equal(ok.checks.find((c) => c.id === "expected").status, "ok");
  const wrong = await R.checkText(json, { expected: "0".repeat(64) });
  assert.equal(wrong.overall, "problems");
  assert.equal(wrong.checks.find((c) => c.id === "expected").status, "fail");
  const short = await R.checkText(json, { expected: "abc" });
  assert.equal(short.checks.find((c) => c.id === "expected").status, "fail");
});

test("check: every kind of edit is caught", async () => {
  const p = await R.buildPackage(recs, meta);
  const edit = async (fn) => {
    const c = clone(p);
    fn(c);
    return R.checkText(JSON.stringify(c));
  };
  const failing = (r) => r.checks.filter((c) => c.status === "fail").map((c) => c.id);

  let r = await edit((c) => (c.records[0].amount = "21.00"));
  assert.equal(r.overall, "problems");
  assert.ok(failing(r).includes("fingerprint") && failing(r).includes("summary"), "amount changed: fingerprint and totals disagree");

  r = await edit((c) => (c.records[2].counterparty = "0x2222222222222222222222222222222222222222"));
  assert.deepEqual(failing(r), ["fingerprint"], "counterparty changed: only the fingerprint notices");

  r = await edit((c) => (c.account = "0x3333333333333333333333333333333333333333"));
  assert.deepEqual(failing(r), ["fingerprint"], "account changed");

  r = await edit((c) => (c.period = { from: "2026-11-23T00:00:00.000Z", to: null }));
  assert.ok(failing(r).includes("period") && failing(r).includes("fingerprint"), "period narrowed under records");

  r = await edit((c) => c.records.pop());
  assert.ok(failing(r).includes("fingerprint") && failing(r).includes("summary"), "a record removed");

  r = await edit((c) => c.records.push({ ...c.records[0] }));
  assert.ok(failing(r).includes("duplicates"), "a record repeated");

  r = await edit((c) => c.records.reverse());
  assert.ok(failing(r).includes("order"), "records out of order");

  r = await edit((c) => (c.summary.feesTotal = "0.00"));
  assert.ok(failing(r).includes("summary"), "totals rewritten alone");

  r = await edit((c) => delete c.summary);
  assert.ok(failing(r).includes("summary"), "totals removed");

  r = await edit((c) => (c.records[0].date = "yesterday"));
  assert.equal(r.overall, "problems");
  assert.ok(failing(r).includes("records"));
  assert.equal(r.data, null, "no totals are shown for records that cannot be read");

  /* The honest limit: rewriting the records AND the fingerprint passes the internal checks and is caught only by
     the sender's fingerprint */
  const forged = clone(p);
  forged.records[0].amount = "21.00";
  forged.summary = R.summarize(forged.records);
  forged.fingerprint.value = await R.fingerprintOf({ account: forged.account, period: forged.period, records: forged.records });
  const fr = await R.checkText(JSON.stringify(forged));
  assert.equal(fr.overall, "consistent", "consistent is not genuine");
  assert.equal(fr.checks.find((c) => c.id === "expected").status, "warn");
  const caught = await R.checkText(JSON.stringify(forged), { expected: p.fingerprint.value });
  assert.equal(caught.overall, "problems");
});

test("check: CSV round trip, including commas, quotes, a formula-looking cell and edits", async () => {
  const odd = clone(recs);
  odd[1].counterparty = '=HYPERLINK("x, y")';
  const p = await R.buildPackage(odd, { ...meta, period: { from: "2026-11-22T00:00:00.000Z", to: "2026-11-23T23:59:59.999Z" } });
  const csv = R.packageToCsv(p);
  const r = await R.checkText(csv);
  assert.equal(r.format, "csv");
  assert.equal(r.overall, "consistent", JSON.stringify(r.checks.filter((c) => c.status === "fail")));
  assert.equal(r.data.fingerprint, p.fingerprint.value, "CSV and JSON give the same fingerprint");
  assert.equal(r.data.records[1].counterparty, '=HYPERLINK("x, y")');
  assert.equal(r.data.account, ACCOUNT);
  assert.deepEqual(r.data.period, p.period);
  assert.equal(r.checks.find((c) => c.id === "derived").status, "ok");

  const edited = csv.replace('"20.00"', '"25.00"');
  const er = await R.checkText(edited);
  assert.equal(er.overall, "problems");
  assert.equal(er.checks.find((c) => c.id === "fingerprint").status, "fail");

  const flip = csv.replace('"into-pool"', '"out-of-pool"');
  assert.equal((await R.checkText(flip)).checks.find((c) => c.id === "derived").status, "fail");

  const crlf = csv.replace(/\n/g, "\r\n");
  assert.equal((await R.checkText(crlf)).overall, "consistent", "Windows line endings and a byte-order mark");
  assert.equal((await R.checkText("﻿" + csv)).overall, "consistent");
});

test("check: first-version files read, with the fingerprint marked as computed", async () => {
  const v1 = JSON.stringify({ kind: "disclosure-package", label: "mock", product: "Test", generatedAt: "2026-11-22T12:00:00.000Z", notice: NO_VIEW_KEY_BANNER, records: [{ ...recs[0], amount: "1,020.00" }] });
  const r = await R.checkText(v1);
  assert.equal(r.format, "json-v1");
  assert.equal(r.overall, "consistent");
  assert.equal(r.checks.find((c) => c.id === "fingerprint").status, "info");
  assert.equal(r.data.summary.byKind.shield.amount, "1020.00");
});

test("check: unreadable input fails cleanly and never throws", async () => {
  for (const t of ["", "   ", "{", "[]", '{"kind":"other"}', '{"kind":"disclosure-package","v":9,"records":[]}', '{"kind":"disclosure-package","v":2}', "just some words", "a,b,c\n1,2,3"]) {
    const r = await R.checkText(t);
    assert.equal(r.overall, "unreadable", JSON.stringify(t));
    assert.equal(r.data, null);
    assert.equal(r.checks[0].status, "fail");
  }
  const many = JSON.stringify({ kind: "disclosure-package", v: 2, records: new Array(R.MAX_RECORDS + 1).fill(recs[0]) });
  assert.equal((await R.checkText(many)).overall, "unreadable");
  /* Hostile cells do not throw */
  const hostile = JSON.stringify({ kind: "disclosure-package", v: 2, records: [null, 1, "x", { date: 1 }, [] ] });
  const h = await R.checkText(hostile);
  assert.equal(h.overall, "problems");
  const proto = await R.checkText('{"kind":"disclosure-package","v":2,"records":[],"summary":{"__proto__":{"x":1}},"fingerprint":{"value":"zz"}}');
  assert.ok(["problems", "consistent"].includes(proto.overall));
});

test("an empty package is allowed and consistent", async () => {
  const p = await R.buildPackage([], meta);
  const r = await R.checkText(R.packageToJson(p));
  assert.equal(r.overall, "consistent");
  assert.equal(r.data.summary.count, 0);
  assert.equal(r.data.summary.firstDate, null);
});
