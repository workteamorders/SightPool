"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { ShieldQuestion } from "lucide-react";
import { USDG_DECIMALS } from "@config/allowlist";
import { decryptPackage, parseEnvelope } from "@/lib/disclosure";
import { KINDS, checkText, groupFingerprint, type Check, type CheckResult, type CheckStatus } from "@/lib/report";
import { formatDate, shortHex } from "@/lib/format";
import type { DisclosureRecord } from "@/lib/pool/types";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Field, FileInput, Input, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Row, Statement } from "@/components/ui/statement";
import { DataTable, type Column } from "@/components/ui/table";

const MAX_BYTES = 2_000_000;
const SHOWN = 100;
const KIND_LABEL = { shield: "Shields", transfer: "Transfers", unshield: "Unshields" } as const;
const BADGE: Record<CheckStatus, { tone: Tone; word: string }> = {
  ok: { tone: "success", word: "Passed" },
  warn: { tone: "warning", word: "Note" },
  fail: { tone: "danger", word: "Failed" },
  info: { tone: "neutral", word: "Info" },
};

/**
 * Checks a disclosure package in this browser. Nothing is uploaded and no request is made: the file is read with
 * the File API, decrypted with WebCrypto when it is encrypted, and checked by pure functions in lib/report.
 */
export function VerifyView() {
  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [expected, setExpected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const run = async () => {
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      let text = pasted;
      if (file) {
        if (file.size > MAX_BYTES) throw new Error("That file is too large to be a disclosure package.");
        text = await file.text();
      }
      if (!text.trim()) throw new Error("Choose a file or paste its contents first.");
      if (text.length > MAX_BYTES) throw new Error("That text is too large to be a disclosure package.");
      const env = parseEnvelope(text.trim());
      if (env) {
        setNeedsPassword(true);
        if (!password) throw new Error("This package is encrypted. Enter its password.");
        text = await decryptPackage(env, password);
      }
      const r = await checkText(text, { expected });
      setResult(r);
      requestAnimationFrame(() => heading.current?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : "The package could not be checked.");
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<DisclosureRecord>[] = [
    { key: "date", header: "Date", cell: (r) => <span className="num text-muted">{formatDate(Date.parse(r.date))}</span> },
    { key: "kind", header: "Action", cell: (r) => r.kind },
    { key: "amount", header: "Amount (USDG)", numeric: true, cell: (r) => r.amount },
    { key: "fee", header: "Fee (USDG)", numeric: true, cell: (r) => r.fee },
    { key: "hash", header: "Public hash", cell: (r) => <span className="num">{shortHex(r.publicHash, 10, 4)}</span> },
    { key: "to", header: "Counterparty", cell: (r) => <span className="num">{r.counterparty ? shortHex(r.counterparty, 10, 4) : "–"}</span> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Notice tone="info" title="What this page can and cannot tell you">
        <p>It shows whether a package is consistent: well formed, with totals that add up and a fingerprint that matches its records. It cannot show the package is genuine. Someone who changes the records can rewrite the fingerprint inside the file too. Only a fingerprint you got from the sender by a different route than the file can rule that out.</p>
        <p className="mt-2">In this build the records are simulated. Nothing is compared with any chain.</p>
      </Notice>

      <Panel as="section" aria-labelledby="in-h" className="flex max-w-form flex-col gap-5 p-6">
        <h2 id="in-h" className="text-20 font-medium">
          Open a package
        </h2>
        <p className="text-14 text-muted">The file stays in this browser. Nothing is uploaded, and this page makes no network request for it.</p>
        <FileInput
          label="Package file"
          hint="CSV or JSON from the Disclosure package page, encrypted or not"
          accept=".csv,.json,text/csv,application/json"
          onFile={(f) => (setFile(f), setResult(null), setError(null), setNeedsPassword(false))}
        />
        <Field label="Or paste the contents" optional hint="Used only when no file is chosen.">
          {({ id, describedBy }) => <Textarea id={id} rows={4} spellCheck={false} aria-describedby={describedBy || undefined} className="num" value={pasted} onChange={(e) => (setPasted(e.target.value), setResult(null), setNeedsPassword(false))} />}
        </Field>
        {needsPassword && (
          <Field label="Package password" hint="Used in this browser to open the file. It is not stored or sent anywhere.">
            {({ id, describedBy }) => <Input id={id} type="password" autoComplete="off" aria-describedby={describedBy || undefined} value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
        )}
        <Field label="Fingerprint from the sender" optional hint="64 characters, spaces are fine. Get it from the sender by a different route than the file, for example a message or the printed cover sheet.">
          {({ id, describedBy }) => <Input id={id} mono autoComplete="off" spellCheck={false} aria-describedby={describedBy || undefined} value={expected} onChange={(e) => (setExpected(e.target.value), setResult(null))} />}
        </Field>
        {error && (
          <p role="alert" className="text-14 text-danger">
            {error}
          </p>
        )}
        <div>
          <Button variant="primary" onClick={run} loading={busy} loadingLabel="Checking" icon={<ShieldQuestion aria-hidden className="size-4" />}>
            Check package
          </Button>
        </div>
      </Panel>

      {result && <Result result={result} headingRef={heading} columns={columns} />}

      <p className="text-14 text-muted prose-measure">
        To prepare a package, open <Link href="/app/keys/" className="link">Disclosure package</Link> in the preview.
      </p>
    </div>
  );
}

function Result({ result, headingRef, columns }: { result: CheckResult; headingRef: React.RefObject<HTMLHeadingElement | null>; columns: Column<DisclosureRecord>[] }) {
  const exp = result.checks.find((c) => c.id === "expected");
  const failed = result.checks.filter((c) => c.status === "fail").length;
  const d = result.data;
  return (
    <section aria-labelledby="res-h" className="flex flex-col gap-6" data-testid="check-result" data-overall={result.overall}>
      <h2 id="res-h" ref={headingRef} tabIndex={-1} className="text-24 font-semibold outline-none">
        Result
      </h2>
      {result.overall === "unreadable" ? (
        <Notice tone="danger" role="alert" title="The file could not be read">
          {result.checks[0]?.detail}
        </Notice>
      ) : result.overall === "problems" ? (
        <Notice tone="danger" role="alert" title={`${failed} check${failed === 1 ? "" : "s"} failed`}>
          Do not rely on this package until the sender explains the differences. The checks below say what does not match.
        </Notice>
      ) : exp?.status === "ok" ? (
        <Notice tone="success" role="status" title="Consistent, and it matches the fingerprint you were given">
          The records are the ones the sender fingerprinted. They are simulated records from the preview.
        </Notice>
      ) : (
        <Notice tone="warning" role="status" title="Consistent, but not compared with the sender's fingerprint">
          Nothing in the file contradicts itself. That does not show it is the file the sender prepared. Enter the fingerprint you were given to check that.
        </Notice>
      )}

      {result.overall !== "unreadable" && (
        <Panel as="div" className="flex flex-col gap-4 p-6">
          <h3 className="text-20 font-medium">Checks</h3>
          <ul className="flex flex-col divide-y divide-line">
            {result.checks.map((c) => (
              <CheckItem key={c.id} c={c} />
            ))}
          </ul>
        </Panel>
      )}

      {d && (
        <>
          <Panel as="div" className="flex max-w-form flex-col gap-4 p-6">
            <h3 className="text-20 font-medium">What the records add up to</h3>
            <Statement label="Totals computed from the records">
              <Row label="Records" value={d.summary.count} mono emphasis />
              {KINDS.map((k) => (
                <Row key={k} label={KIND_LABEL[k]} value={`${d.summary.byKind[k].count} · ${d.summary.byKind[k].amount} USDG`} mono />
              ))}
              <Row label="Fees" value={`${d.summary.feesTotal} USDG`} mono />
              <Row label="First record" value={d.summary.firstDate ? formatDate(Date.parse(d.summary.firstDate)) : "–"} mono />
              <Row label="Last record" value={d.summary.lastDate ? formatDate(Date.parse(d.summary.lastDate)) : "–"} mono />
            </Statement>
            <Statement label="What the file states about itself">
              <Row label="Account" value={d.account ?? "None stated"} mono />
              <Row label="Period" value={d.period.from || d.period.to ? `${d.period.from ?? "start"} to ${d.period.to ?? "now"}` : "None stated"} mono />
              <Row label="Prepared" value={d.generatedAt ?? "Not stated"} mono />
              <Row label="Label" value={d.label ?? "Not stated"} />
            </Statement>
            <div className="flex flex-col gap-2">
              <p className="text-14 text-muted">Fingerprint of these records (SHA-256)</p>
              <p className="num break-words text-16 font-medium leading-relaxed" data-testid="computed-fingerprint">
                {groupFingerprint(d.fingerprint)}
              </p>
            </div>
          </Panel>
          {d.records.length > 0 && (
            <div className="flex flex-col gap-3">
              <h3 className="text-20 font-medium">Records</h3>
              <DataTable caption="Records in the package" rows={d.records.slice(0, SHOWN)} columns={columns} rowKey={(r) => r.publicHash + r.date} />
              <p className="text-14 text-muted">
                Showing {Math.min(SHOWN, d.records.length)} of {d.records.length}.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CheckItem({ c }: { c: Check }) {
  const b = BADGE[c.status];
  return (
    <li className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4" data-check={c.id} data-status={c.status}>
      <span className="sm:w-24 sm:flex-none">
        <Badge tone={b.tone}>{b.word}</Badge>
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-14 font-medium text-text">{c.title}</span>
        <span className="text-14 text-muted">{c.detail}</span>
      </span>
    </li>
  );
}
