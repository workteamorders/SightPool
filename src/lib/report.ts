import { USDG_DECIMALS } from "../../config/allowlist";
import { NO_VIEW_KEY_BANNER } from "./disclosure";
import { plainAmount } from "./format";
import type { ActionKind, DisclosureRecord } from "./pool/types";

/**
 * Disclosure package, version 2: the records you chose, a summary computed from them and a fingerprint (SHA-256)
 * over the account, the period and the records. Everything here is pure and runs in the browser. Nothing is sent
 * anywhere, and nothing is read from a chain.
 *
 * What the fingerprint can and cannot do: it shows the file is consistent and lets two people confirm they hold the
 * same records. It does not show the records are genuine. A fingerprint written inside the file can be rewritten
 * together with the records, so it only protects against changes when the recipient gets it from the sender by a
 * different route than the file. The check page says so in words.
 */
export const PACKAGE_VERSION = 2;
export const FINGERPRINT_DOMAIN = "disclosure-package/2";
export const MAX_RECORDS = 5000;
export const KINDS: readonly ActionKind[] = ["shield", "transfer", "unshield"];
export const DIRECTION: Record<ActionKind, "into-pool" | "within-pool" | "out-of-pool"> = {
  shield: "into-pool",
  transfer: "within-pool",
  unshield: "out-of-pool",
};

export interface Period {
  /** ISO time, inclusive. null means from the start. */
  from: string | null;
  /** ISO time, inclusive. null means until now. */
  to: string | null;
}
export interface KindTotals {
  count: number;
  amount: string;
  fee: string;
}
export interface Summary {
  count: number;
  byKind: Record<ActionKind, KindTotals>;
  feesTotal: string;
  firstDate: string | null;
  lastDate: string | null;
}
export interface PackageV2 {
  kind: "disclosure-package";
  v: 2;
  label: "mock";
  product: string;
  generatedAt: string;
  account: string | null;
  period: Period;
  notice: string;
  summary: Summary;
  fingerprint: { algorithm: "SHA-256"; covers: "account, period and records"; value: string };
  records: DisclosureRecord[];
}
export interface PackageMeta {
  generatedAt: string;
  product: string;
  account: string | null;
  period: Period;
}

/* ---------- amounts (bigint only) ---------- */

const AMOUNT = new RegExp(`^(\\d{1,3}(,\\d{3})+|\\d{1,15})(\\.\\d{1,${USDG_DECIMALS}})?$`);

/** Units of a decimal amount as written in a file, or null if it is not one. Thousands commas are tolerated for
 *  files written by the first version of the package. */
export function unitsOf(s: string): bigint | null {
  const t = s.trim();
  if (!AMOUNT.test(t)) return null;
  const [whole = "", frac = ""] = t.replace(/,/g, "").split(".");
  return BigInt(whole + frac.padEnd(USDG_DECIMALS, "0"));
}

const ZERO_TOTALS = (): Record<ActionKind, { count: number; amount: bigint; fee: bigint }> => ({
  shield: { count: 0, amount: 0n, fee: 0n },
  transfer: { count: 0, amount: 0n, fee: 0n },
  unshield: { count: 0, amount: 0n, fee: 0n },
});

/** Totals computed from the records. Records with an unreadable amount or fee are left out of the sums (the record
 *  check reports them separately). */
export function summarize(records: readonly Pick<DisclosureRecord, "date" | "kind" | "amount" | "fee">[]): Summary {
  const t = ZERO_TOTALS();
  let first: string | null = null;
  let last: string | null = null;
  for (const r of records) {
    const bucket = t[r.kind];
    if (!bucket) continue;
    bucket.count += 1;
    bucket.amount += unitsOf(r.amount) ?? 0n;
    bucket.fee += unitsOf(r.fee) ?? 0n;
    if (first === null || r.date < first) first = r.date;
    if (last === null || r.date > last) last = r.date;
  }
  const out = (k: ActionKind): KindTotals => ({ count: t[k].count, amount: plainAmount(t[k].amount, USDG_DECIMALS), fee: plainAmount(t[k].fee, USDG_DECIMALS) });
  return {
    count: records.length,
    byKind: { shield: out("shield"), transfer: out("transfer"), unshield: out("unshield") },
    feesTotal: plainAmount(t.shield.fee + t.transfer.fee + t.unshield.fee, USDG_DECIMALS),
    firstDate: first,
    lastDate: last,
  };
}

/* ---------- fingerprint ---------- */

/** The exact text the fingerprint is computed over. One line per record, each line a JSON array, so no field can
 *  run into the next. */
export function canonicalText(c: { account: string | null; period: Period; records: readonly DisclosureRecord[] }): string {
  const head = JSON.stringify({ v: PACKAGE_VERSION, account: c.account, from: c.period.from, to: c.period.to });
  const lines = c.records.map((r) => JSON.stringify([r.date, r.kind, r.amount, r.fee, r.publicHash, r.commitment, r.counterparty, r.label]));
  return [FINGERPRINT_DOMAIN, head, ...lines].join("\n");
}

export async function fingerprintOf(c: { account: string | null; period: Period; records: readonly DisclosureRecord[] }): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalText(c)) as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Eight groups of eight characters, for reading aloud or typing. */
export const groupFingerprint = (hex: string) => (hex.match(/.{1,8}/g) ?? []).join(" ");

/** Lowercase hex only, so a fingerprint typed with spaces or capitals still compares. */
export const normalizeFingerprint = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, "");

/* ---------- build ---------- */

/** For an unshield: whether the payout address is the account's own address. Empty for other actions. */
export function payoutToAccount(r: Pick<DisclosureRecord, "kind" | "counterparty">, account: string | null): "yes" | "no" | "" {
  if (r.kind !== "unshield") return "";
  return account !== null && r.counterparty.toLowerCase() === account.toLowerCase() ? "yes" : "no";
}

export async function buildPackage(records: DisclosureRecord[], meta: PackageMeta): Promise<PackageV2> {
  return {
    kind: "disclosure-package",
    v: PACKAGE_VERSION,
    label: "mock",
    product: meta.product,
    generatedAt: meta.generatedAt,
    account: meta.account,
    period: meta.period,
    notice: NO_VIEW_KEY_BANNER,
    summary: summarize(records),
    fingerprint: { algorithm: "SHA-256", covers: "account, period and records", value: await fingerprintOf({ account: meta.account, period: meta.period, records }) },
    records,
  };
}

export const packageToJson = (p: PackageV2) => JSON.stringify(p, null, 2);

/** Columns of the CSV. The last two besides the label are derived from the others and are not part of the fingerprint. */
export const CSV_COLUMNS = ["date", "kind", "direction", "amount", "fee", "publicHash", "commitment", "counterparty", "payoutToAccount", "label"] as const;

const csvCell = (v: string) => {
  /* Neutralise spreadsheet formula injection and quote everything. */
  const cell = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${cell.replace(/"/g, '""')}"`;
};

export function packageToCsv(p: PackageV2): string {
  const head = [
    `# ${p.product} disclosure package (mock data). Generated ${p.generatedAt}.`,
    `# ${p.notice}`,
    `# account: ${p.account ?? "none"}`,
    `# period: ${p.period.from ?? "all"} to ${p.period.to ?? "all"}`,
    `# fingerprint (SHA-256, covers account, period and records): ${p.fingerprint.value}`,
  ];
  const rows = p.records.map((r) => {
    const derived: Record<string, string> = { direction: DIRECTION[r.kind] ?? "", payoutToAccount: payoutToAccount(r, p.account) };
    return CSV_COLUMNS.map((c) => csvCell(c in derived ? (derived[c] ?? "") : String(r[c as keyof DisclosureRecord]))).join(",");
  });
  return [...head, CSV_COLUMNS.join(","), ...rows].join("\n") + "\n";
}

/* ---------- check ---------- */

export type CheckStatus = "ok" | "warn" | "fail" | "info";
export interface Check {
  id: string;
  status: CheckStatus;
  title: string;
  detail: string;
}
export interface CheckResult {
  format: "json-v2" | "json-v1" | "csv" | "unreadable";
  overall: "consistent" | "problems" | "unreadable";
  checks: Check[];
  /** Present when the records could be read. */
  data: {
    product: string | null;
    generatedAt: string | null;
    label: string | null;
    account: string | null;
    period: Period;
    records: DisclosureRecord[];
    summary: Summary;
    fingerprint: string;
    declaredFingerprint: string | null;
  } | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const isIso = (s: string) => ISO.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString() === s;
const FIELDS = ["date", "kind", "amount", "fee", "publicHash", "commitment", "counterparty", "label"] as const;
const isKind = (k: string): k is ActionKind => (KINDS as readonly string[]).includes(k);
const MORE = 4;

function list(problems: string[]): string {
  if (problems.length <= MORE) return problems.join(" ");
  return `${problems.slice(0, MORE).join(" ")} And ${problems.length - MORE} more.`;
}

/** Problems with one record, as short sentences. */
function recordProblems(r: unknown, row: number): string[] {
  const at = `Row ${row}:`;
  if (typeof r !== "object" || r === null) return [`${at} not a record.`];
  const o = r as Record<string, unknown>;
  const out: string[] = [];
  for (const f of FIELDS) if (typeof o[f] !== "string") out.push(`${at} "${f}" is missing or not text.`);
  if (out.length) return out;
  const g = (f: (typeof FIELDS)[number]) => o[f] as string;
  if (!isIso(g("date"))) out.push(`${at} the date is not a UTC time like 2026-11-22T10:00:00.000Z.`);
  if (!isKind(g("kind"))) out.push(`${at} "${g("kind")}" is not shield, transfer or unshield.`);
  const a = unitsOf(g("amount"));
  if (a === null || a <= 0n) out.push(`${at} the amount is not a decimal number above zero.`);
  if (unitsOf(g("fee")) === null) out.push(`${at} the fee is not a decimal number.`);
  if (!g("publicHash") || g("publicHash").length > 200) out.push(`${at} the public hash is empty or too long.`);
  if (isKind(g("kind"))) {
    if (g("kind") === "shield" && g("counterparty") !== "") out.push(`${at} a shield should have no counterparty.`);
    if (g("kind") !== "shield" && g("counterparty") === "") out.push(`${at} a ${g("kind")} should have a counterparty.`);
  }
  return out;
}

/* A small CSV reader: quoted cells, doubled quotes, newlines inside quotes. */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") (row.push(cell), (cell = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) (row.push(cell), rows.push(row));
  return rows;
}

const unneutralise = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

interface Parsed {
  format: CheckResult["format"];
  product: string | null;
  generatedAt: string | null;
  label: string | null;
  account: string | null;
  period: Period;
  declaredFingerprint: string | null;
  declaredSummary: unknown;
  records: unknown[];
  derived: { direction?: string; payoutToAccount?: string }[];
}

function parseJson(text: string): Parsed | string {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return "The file is not valid JSON.";
  }
  if (typeof j !== "object" || j === null) return "The file is not a disclosure package.";
  const o = j as Record<string, unknown>;
  if (o.kind !== "disclosure-package") return "The file is not a disclosure package.";
  if (!Array.isArray(o.records)) return "The file has no list of records.";
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  if (o.v === PACKAGE_VERSION) {
    const per = (typeof o.period === "object" && o.period !== null ? o.period : {}) as Record<string, unknown>;
    const fp = (typeof o.fingerprint === "object" && o.fingerprint !== null ? o.fingerprint : {}) as Record<string, unknown>;
    return {
      format: "json-v2",
      product: str(o.product),
      generatedAt: str(o.generatedAt),
      label: str(o.label),
      account: str(o.account),
      period: { from: str(per.from), to: str(per.to) },
      declaredFingerprint: str(fp.value),
      declaredSummary: o.summary,
      records: o.records,
      derived: [],
    };
  }
  if (o.v === undefined) {
    /* Files from the first version: no version, account, period, summary or fingerprint. */
    return { format: "json-v1", product: str(o.product), generatedAt: str(o.generatedAt), label: str(o.label), account: null, period: { from: null, to: null }, declaredFingerprint: null, declaredSummary: undefined, records: o.records, derived: [] };
  }
  return `This package is version ${String(o.v)}, which this page does not read.`;
}

function parseCsv(text: string): Parsed | string {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const meta = new Map<string, string>();
  let i = 0;
  let product: string | null = null;
  let generatedAt: string | null = null;
  for (; i < lines.length && (lines[i] ?? "").startsWith("#"); i++) {
    const l = (lines[i] ?? "").slice(1).trim();
    const first = /^(.*) disclosure package \(mock data\)\. Generated (\S+)\.$/.exec(l);
    if (first) (product = first[1] ?? null), (generatedAt = first[2] ?? null);
    const kv = /^(account|period|fingerprint[^:]*):\s*(.*)$/.exec(l);
    if (kv) meta.set((kv[1] ?? "").startsWith("fingerprint") ? "fingerprint" : (kv[1] as string), kv[2] ?? "");
  }
  const rows = parseCsvRows(lines.slice(i).join("\n"));
  const header = rows[0];
  if (!header) return "The file has no header row.";
  const col = (name: string) => header.indexOf(name);
  for (const f of FIELDS) if (col(f) < 0) return `The header has no "${f}" column.`;
  const records: unknown[] = [];
  const derived: Parsed["derived"] = [];
  for (const row of rows.slice(1)) {
    const rec: Record<string, string> = {};
    for (const f of FIELDS) rec[f] = unneutralise(row[col(f)] ?? "");
    records.push(rec);
    derived.push({
      direction: col("direction") >= 0 ? (row[col("direction")] ?? "") : undefined,
      payoutToAccount: col("payoutToAccount") >= 0 ? (row[col("payoutToAccount")] ?? "") : undefined,
    });
  }
  const per = /^(\S+) to (\S+)$/.exec(meta.get("period") ?? "");
  const acc = meta.get("account");
  return {
    format: "csv",
    product,
    generatedAt,
    label: (records[0] as Record<string, string> | undefined)?.label ?? null,
    account: acc === undefined || acc === "none" || acc === "" ? null : acc,
    period: { from: !per || per[1] === "all" ? null : (per[1] as string), to: !per || per[2] === "all" ? null : (per[2] as string) },
    declaredFingerprint: meta.get("fingerprint") || null,
    declaredSummary: undefined,
    records,
    derived,
  };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The summary as written in a file, put into the same shape and key order as `summarize` returns, so the two can
 *  be compared as text. A missing or misshapen part stays undefined and makes the comparison fail. */
function normSummary(x: unknown): unknown {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const obj = (v: unknown) => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
  const kt = (v: unknown) => {
    const t = obj(v);
    return { count: t.count, amount: t.amount, fee: t.fee };
  };
  const bk = obj(o.byKind);
  return { count: o.count, byKind: { shield: kt(bk.shield), transfer: kt(bk.transfer), unshield: kt(bk.unshield) }, feesTotal: o.feesTotal, firstDate: o.firstDate, lastDate: o.lastDate };
}

/** Reads a package (JSON or CSV text) and runs every check. `expected` is a fingerprint the sender gave the reader
 *  by another route. Never throws for bad input. */
export async function checkText(text: string, opts: { expected?: string } = {}): Promise<CheckResult> {
  const trimmed = text.trim();
  const unreadable = (detail: string): CheckResult => ({
    format: "unreadable",
    overall: "unreadable",
    checks: [{ id: "read", status: "fail", title: "The file could not be read", detail }],
    data: null,
  });
  if (!trimmed) return unreadable("The file is empty.");
  const parsed = trimmed.startsWith("{") ? parseJson(trimmed) : parseCsv(trimmed);
  if (typeof parsed === "string") return unreadable(parsed);
  if (parsed.records.length > MAX_RECORDS) return unreadable(`The file has more than ${MAX_RECORDS} records, which is more than a package from this interface holds.`);

  const checks: Check[] = [];
  const push = (id: string, status: CheckStatus, title: string, detail: string) => checks.push({ id, status, title, detail });
  const kindName = { "json-v2": "JSON, version 2", "json-v1": "JSON, first version", csv: "CSV" }[parsed.format as "json-v2" | "json-v1" | "csv"];
  push("read", "ok", "The file was read", `Format: ${kindName}. ${parsed.records.length} record${parsed.records.length === 1 ? "" : "s"}.`);

  /* Records */
  const problems = parsed.records.flatMap((r, i) => recordProblems(r, i + 1));
  if (problems.length) {
    push("records", "fail", "Some records are not well formed", list(problems));
    return { format: parsed.format, overall: "problems", checks, data: null };
  }
  const records = parsed.records as DisclosureRecord[];
  push("records", "ok", "Every record is well formed", "Dates, actions, amounts, fees and hashes have the expected shape.");

  const sorted = records.every((r, i) => i === 0 || (records[i - 1] as DisclosureRecord).date <= r.date);
  push("order", sorted ? "ok" : "fail", sorted ? "Records are in date order" : "Records are not in date order", sorted ? "Oldest first." : "A package from this interface lists the oldest record first.");

  const seen = new Set<string>();
  const dup: DisclosureRecord[] = [];
  for (const r of records) (seen.has(r.publicHash) ? dup.push(r) : seen.add(r.publicHash));
  push("duplicates", dup.length ? "fail" : "ok", dup.length ? "A public hash appears twice" : "No public hash appears twice", dup.length ? `${dup.length} repeated: ${dup.slice(0, 3).map((r) => r.publicHash).join(", ")}.` : "Each action has its own hash.");

  const { from, to } = parsed.period;
  if (from !== null || to !== null) {
    const bad = (from !== null && !isIso(from)) || (to !== null && !isIso(to));
    const outside = records.filter((r) => (from !== null && r.date < from) || (to !== null && r.date > to));
    if (bad) push("period", "fail", "The period is not readable", "The period must be UTC times like 2026-11-22T10:00:00.000Z.");
    else push("period", outside.length ? "fail" : "ok", outside.length ? "Records fall outside the stated period" : "Every record is inside the stated period", outside.length ? `${outside.length} record${outside.length === 1 ? "" : "s"} outside ${from ?? "the start"} to ${to ?? "now"}.` : `${from ?? "the start"} to ${to ?? "now"}.`);
  } else push("period", "info", "No period is stated", "The package covers all activity it holds.");

  const labels = new Set(records.map((r) => r.label));
  if (labels.size === 1 && labels.has("mock")) push("label", "info", "These records are simulated", 'Every record is labelled "mock". They come from the preview and were not read from any chain.');
  else push("label", "warn", "Unexpected record labels", `Labels found: ${[...labels].join(", ") || "none"}. This page only reads packages from the preview.`);

  /* Derived columns, when a CSV carries them */
  if (parsed.format === "csv" && parsed.derived.some((d) => d.direction !== undefined)) {
    const wrong = records.filter((r, i) => {
      const d = parsed.derived[i] as Parsed["derived"][number];
      return (d.direction !== undefined && d.direction !== DIRECTION[r.kind]) || (d.payoutToAccount !== undefined && d.payoutToAccount !== payoutToAccount(r, parsed.account));
    });
    push("derived", wrong.length ? "fail" : "ok", wrong.length ? "A derived column disagrees with the record" : "The derived columns agree with the records", wrong.length ? `${wrong.length} row${wrong.length === 1 ? "" : "s"}: the direction or the payout flag does not follow from the action and account.` : "Direction and payout flag follow from the action and the account.");
  }

  /* Totals and fingerprint */
  const summary = summarize(records);
  if (parsed.format === "json-v2") {
    const declaredSummary = normSummary(parsed.declaredSummary);
    const ok = declaredSummary !== null && sameJson(declaredSummary, summary);
    push("summary", ok ? "ok" : "fail", ok ? "The totals match the records" : "The stated totals do not match the records", ok ? "Counts, amounts and fees were added up again from the records." : "The totals written in the file differ from the totals of its records. Use the totals below, which are computed from the records.");
  } else push("summary", "info", "The file states no totals", "The totals below were added up from the records.");

  const fingerprint = await fingerprintOf({ account: parsed.account, period: parsed.period, records });
  const declared = parsed.declaredFingerprint;
  if (declared !== null) {
    const same = normalizeFingerprint(declared) === fingerprint;
    push("fingerprint", same ? "ok" : "fail", same ? "The fingerprint inside the file matches its records" : "The fingerprint inside the file does not match its records", same ? "The records were not changed after the fingerprint was written." : "The records, the account or the period were changed after the fingerprint was written, or the file was edited by hand.");
  } else push("fingerprint", "info", "The file carries no fingerprint", "This is a file from the first version of the package. The fingerprint below is computed from its records; it helps only if the sender computed it the same way.");

  const expected = opts.expected?.trim();
  if (expected) {
    const e = normalizeFingerprint(expected);
    if (e.length !== 64) push("expected", "fail", "The fingerprint you entered is not complete", "A fingerprint has 64 characters from 0 to 9 and a to f. Spaces are fine.");
    else if (e === fingerprint) push("expected", "ok", "It matches the fingerprint you were given", "The records are the ones the sender fingerprinted.");
    else push("expected", "fail", "It does not match the fingerprint you were given", "These records are not the ones the sender fingerprinted, or the fingerprint was copied wrongly. Ask the sender again, by a different route than the file.");
  } else push("expected", "warn", "Not compared with the sender's fingerprint", "The checks above show the file is consistent, not that it is genuine. To rule out changes, ask the sender for the fingerprint by a different route than the file (a message or the printed cover sheet) and enter it above.");

  push("chain", "info", "Not compared with any chain", "This build does not read real transactions. The public hashes are simulated and exist on no chain.");

  const overall: CheckResult["overall"] = checks.some((c) => c.status === "fail") ? "problems" : "consistent";
  return {
    format: parsed.format,
    overall,
    checks,
    data: { product: parsed.product, generatedAt: parsed.generatedAt, label: parsed.label, account: parsed.account, period: parsed.period, records, summary, fingerprint, declaredFingerprint: declared },
  };
}
