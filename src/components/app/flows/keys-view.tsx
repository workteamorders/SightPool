"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Copy, Download, FileCheck2, Printer } from "lucide-react";
import { brand } from "@config/brand";
import { KDF, NO_VIEW_KEY_BANNER, encryptPackage, passwordProblem, type ExportLogEntry } from "@/lib/disclosure";
import { KINDS, buildPackage, groupFingerprint, packageToCsv, packageToJson, summarize, type Summary } from "@/lib/report";
import { MOCK_WALLET } from "@/lib/pool/mock";
import type { DisclosureRecord } from "@/lib/pool/types";
import { KEYS, readJson, writeJson } from "@/lib/storage";
import { formatDate } from "@/lib/format";
import { Notice } from "@/components/ui/notice";
import { Panel } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-styles";
import { Field, Input, RadioGroup, Switch } from "@/components/ui/field";
import { EmptyState, ErrorState, StatementSkeleton } from "@/components/ui/states";
import { Paper, PaperBand, Stamp } from "@/components/ui/paper";
import { Row, Statement } from "@/components/ui/statement";
import { useToast } from "@/components/ui/toast";
import { useApp } from "../app-context";

type Range = "all" | "30d" | "7d" | "custom";

const DAY = 86_400_000;
const KIND_LABEL = { shield: "Shields", transfer: "Transfers", unshield: "Unshields" } as const;

/** The window a range stands for. Presets start at the beginning of a UTC day, so the period written into a package
 *  is a clean time and the same all day. Custom dates cover whole UTC days, both ends included. */
function windowOf(range: Range, fromDay: string, toDay: string, now: number): { from?: number; to?: number; error: string | null } {
  if (range === "all") return { error: null };
  if (range !== "custom") return { from: Math.floor((now - (range === "30d" ? 30 : 7) * DAY) / DAY) * DAY, error: null };
  const from = fromDay ? Date.parse(`${fromDay}T00:00:00.000Z`) : undefined;
  const to = toDay ? Date.parse(`${toDay}T23:59:59.999Z`) : undefined;
  if (from === undefined && to === undefined) return { error: "Choose at least one date." };
  if (Number.isNaN(from ?? 0) || Number.isNaN(to ?? 0)) return { error: "That date is not valid." };
  if (from !== undefined && to !== undefined && from > to) return { error: "The start date is after the end date." };
  return { from, to, error: null };
}

function download(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Sheet {
  generatedAt: string;
  account: string | null;
  period: { from: string | null; to: string | null };
  summary: Summary;
  fingerprint: string;
  file: string;
  encrypted: boolean;
}

const SummaryRows = ({ s }: { s: Summary }) => (
  <>
    <Row label="Records" value={s.count} mono emphasis />
    {KINDS.map((k) => (
      <Row key={k} label={KIND_LABEL[k]} value={`${s.byKind[k].count} · ${s.byKind[k].amount} USDG`} mono />
    ))}
    <Row label="Fees" value={`${s.feesTotal} USDG`} mono hint="Added up from the fee of each record" />
  </>
);

export function KeysView() {
  const { client, version, regionAllows } = useApp();
  const { toast } = useToast();
  const [count, setCount] = useState<number | null>(null);
  const [range, setRange] = useState<Range>("all");
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [preview, setPreview] = useState<{ records: DisclosureRecord[]; summary: Summary } | null>(null);
  const [format, setFormat] = useState<"csv" | "json">("csv");
  const [encrypt, setEncrypt] = useState(true);
  const [pw, setPw] = useState("");
  const [pwTouched, setPwTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [log, setLog] = useState<ExportLogEntry[]>([]);
  const [sheet, setSheet] = useState<Sheet | null>(null);

  const win = windowOf(range, fromDay, toDay, Date.now());

  useEffect(() => {
    void client.exportDisclosure().then((r) => setCount(r.length));
    setLog(readJson<ExportLogEntry[]>(KEYS.exportLog, []));
  }, [client, version]);

  useEffect(() => {
    let live = true;
    const w = windowOf(range, fromDay, toDay, Date.now());
    if (w.error) {
      setPreview(null);
      return;
    }
    void client.exportDisclosure({ from: w.from, to: w.to }).then((records) => live && setPreview({ records, summary: summarize(records) }));
    return () => {
      live = false;
    };
  }, [client, version, range, fromDay, toDay]);

  const pwError = encrypt ? passwordProblem(pw) : null;

  const prepare = async () => {
    setPwTouched(true);
    if (pwError || win.error) return;
    setBusy(true);
    setErr(null);
    try {
      const records = await client.exportDisclosure({ from: win.from, to: win.to });
      const meta = {
        generatedAt: new Date().toISOString(),
        product: brand.name,
        account: MOCK_WALLET as string,
        period: { from: win.from === undefined ? null : new Date(win.from).toISOString(), to: win.to === undefined ? null : new Date(win.to).toISOString() },
      };
      const pkg = await buildPackage(records, meta);
      const plain = format === "csv" ? packageToCsv(pkg) : packageToJson(pkg);
      const base = `disclosure-package-mock-${meta.generatedAt.slice(0, 10)}`;
      let file: string;
      if (encrypt) {
        const env = await encryptPackage(plain, pw, format === "csv" ? "text/csv" : "application/json");
        file = `${base}.${format}.encrypted.json`;
        download(file, JSON.stringify(env, null, 2), "application/json");
      } else {
        file = `${base}.${format}`;
        download(file, plain, format === "csv" ? "text/csv" : "application/json");
      }
      /* Log time, format, count, whether it was encrypted and a short fingerprint. Never the content, the password or a key. */
      const entry: ExportLogEntry = { at: Date.now(), format, records: records.length, encrypted: encrypt, fp: pkg.fingerprint.value.slice(0, 12) };
      const next = [entry, ...readJson<ExportLogEntry[]>(KEYS.exportLog, [])].slice(0, 20);
      writeJson(KEYS.exportLog, next);
      setLog(next);
      setSheet({ generatedAt: meta.generatedAt, account: meta.account, period: meta.period, summary: pkg.summary, fingerprint: pkg.fingerprint.value, file, encrypted: encrypt });
      setPw("");
      setPwTouched(false);
      toast({ title: "Package prepared", body: `${records.length} record${records.length === 1 ? "" : "s"}${encrypt ? ", encrypted" : ""}. Check your downloads.`, tone: "success" });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The package could not be prepared.");
    } finally {
      setBusy(false);
    }
  };

  const copyFingerprint = async () => {
    if (!sheet) return;
    try {
      await navigator.clipboard.writeText(sheet.fingerprint);
      toast({ title: "Fingerprint copied", tone: "success" });
    } catch {
      toast({ title: "Could not copy", body: "Select the fingerprint and copy it by hand.", tone: "warning" });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-32 font-semibold">Disclosure package</h1>
        <p className="text-16 text-muted prose-measure">Prepare a record of your own activity for an auditor or tax advisor, with totals and a fingerprint they can check. A cryptographic view key is offered only if the underlying protocol provides one.</p>
      </div>
      <Notice tone="warning" title="No view-only key">
        {NO_VIEW_KEY_BANNER}
      </Notice>

      {count === null ? (
        <StatementSkeleton rows={3} label="Loading activity" />
      ) : count === 0 ? (
        <EmptyState title="Nothing to disclose yet" action={<Link href="/app/shield/" className={buttonClass("primary", "md")}>Shield mock USDG</Link>}>
          A package is built from your activity. Do a mock shield first.
        </EmptyState>
      ) : (
        <Panel as="section" aria-labelledby="prep-h" className="flex max-w-form flex-col gap-6 p-6">
          <h2 id="prep-h" className="text-20 font-medium">
            Prepare a package
          </h2>
          <RadioGroup
            legend="Which activity"
            name="range"
            value={range}
            onChange={setRange}
            options={[
              { value: "all", label: "All mock activity", hint: `${count} record${count === 1 ? "" : "s"}` },
              { value: "30d", label: "Last 30 days", hint: "From the start of that UTC day" },
              { value: "7d", label: "Last 7 days", hint: "From the start of that UTC day" },
              { value: "custom", label: "Choose dates", hint: "Whole UTC days, both ends included" },
            ]}
          />
          {range === "custom" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="From (UTC date)" optional>
                {({ id }) => <Input id={id} type="date" value={fromDay} onChange={(e) => setFromDay(e.target.value)} />}
              </Field>
              <Field label="To (UTC date)" optional error={pwTouched || fromDay || toDay ? win.error : null}>
                {({ id, describedBy, invalid }) => <Input id={id} type="date" value={toDay} invalid={invalid} aria-describedby={describedBy || undefined} onChange={(e) => setToDay(e.target.value)} />}
              </Field>
            </div>
          )}
          <Statement label="What is in this package">
            {win.error ? (
              <Row label="Records" value={win.error} />
            ) : preview ? (
              <SummaryRows s={preview.summary} />
            ) : (
              <Row label="Records" value="Counting" />
            )}
          </Statement>
          <RadioGroup
            legend="Format"
            name="format"
            value={format}
            onChange={setFormat}
            options={[
              { value: "csv", label: "CSV", hint: "Opens in a spreadsheet. Plain numbers, no thousands separators. Formula characters are neutralised." },
              { value: "json", label: "JSON", hint: "Structured, for tools. Includes the totals." },
            ]}
          />
          <Switch label="Encrypt with a password" checked={encrypt} onChange={setEncrypt} hint="Recommended. Share the password with your advisor by a different channel." />
          {encrypt && (
            <Field label="Password" hint="At least 12 characters. It is not stored anywhere. If you lose it, the file cannot be opened." error={pwTouched ? pwError : null} counter={{ value: pw.length, max: 256 }}>
              {({ id, describedBy, invalid }) => (
                <Input id={id} type="password" autoComplete="new-password" value={pw} invalid={invalid} aria-describedby={describedBy || undefined} onChange={(e) => setPw(e.target.value)} onBlur={() => setPwTouched(true)} />
              )}
            </Field>
          )}
          <Statement label="How the file is built">
            <Row label="Columns" value={format === "csv" ? "Date, action, direction, amount, fee, public hash, commitment, counterparty, payout to account, label" : "Date, action, amount, fee, public hash, commitment, counterparty, label"} />
            <Row label="Fingerprint" value="SHA-256 over the account, the period and the records" />
            <Row label="Encryption" value={encrypt ? `AES-GCM 256, key from PBKDF2-SHA-256 (${KDF.iterations.toLocaleString("en-US")} rounds)` : "None"} />
            <Row label="Where it goes" value="Your downloads folder only" />
          </Statement>
          {err && <ErrorState title="Package not prepared" what={err} funds="Nothing was shared or uploaded." next="Fix the issue and try again." onRetry={prepare} />}
          <div>
            <Button variant="primary" onClick={prepare} loading={busy} loadingLabel="Preparing" disabled={!regionAllows || Boolean(win.error)} icon={<Download aria-hidden className="size-4" />}>
              Prepare package
            </Button>
          </div>
        </Panel>
      )}

      {sheet && (
        <section aria-labelledby="sheet-h" className="flex max-w-form flex-col gap-4">
          <h2 id="sheet-h" className="text-20 font-medium">
            Cover sheet
          </h2>
          <p className="text-14 text-muted">Give this sheet, or just the fingerprint, to your advisor by a different route than the file. It lets them tell whether the file they received is the one you prepared.</p>
          <Paper className="print-sheet overflow-hidden">
            <PaperBand fileRef={`Cover sheet · ${sheet.file}`} className="pr-4">
              <Stamp>Mock</Stamp>
            </PaperBand>
            <div className="flex flex-col gap-4 px-4 py-4">
              <p className="text-20 font-medium">Disclosure package · cover sheet</p>
              <Statement label="Package details">
                <Row label="Prepared" value={formatDate(Date.parse(sheet.generatedAt))} mono />
                <Row label="Account" value={sheet.account ?? "None"} mono />
                <Row label="Period" value={sheet.period.from || sheet.period.to ? `${sheet.period.from?.slice(0, 10) ?? "start"} to ${sheet.period.to?.slice(0, 10) ?? "now"}` : "All activity"} mono />
                <SummaryRows s={sheet.summary} />
                <Row label="File" value={sheet.file} mono hint={sheet.encrypted ? "Encrypted. The password goes by another route." : "Not encrypted"} />
              </Statement>
              <div className="flex flex-col gap-2">
                <p className="text-14 text-muted">Fingerprint (SHA-256)</p>
                <p className="num break-words text-16 font-medium leading-relaxed" data-testid="fingerprint">
                  {groupFingerprint(sheet.fingerprint)}
                </p>
                <p className="text-12 text-muted">Check the file on the interface&apos;s “Check a package” page. A file that matches its own records is consistent; only this fingerprint, given separately, shows it is the file that was prepared.</p>
              </div>
            </div>
            <div className="paper-tear">
              <p className="px-4 py-3 text-12 text-muted">Mock mode: no real funds are moved. The records are simulated and are not on any chain. {NO_VIEW_KEY_BANNER}</p>
            </div>
          </Paper>
          <div className="no-print flex flex-wrap gap-3">
            <Button onClick={() => window.print()} icon={<Printer aria-hidden className="size-4" />}>
              Print or save as PDF
            </Button>
            <Button onClick={copyFingerprint} icon={<Copy aria-hidden className="size-4" />}>
              Copy fingerprint
            </Button>
          </div>
        </section>
      )}

      <Panel as="section" aria-labelledby="check-h" className="no-print flex max-w-form flex-col gap-3 p-6">
        <h2 id="check-h" className="text-20 font-medium">
          Check a package
        </h2>
        <p className="text-14 text-muted">Open a package, yours or one you were sent, and see whether it is consistent. Encrypted packages open here with their password. Everything happens in this browser.</p>
        <div>
          <Link href="/verify/" className={buttonClass("secondary", "md")}>
            <FileCheck2 aria-hidden className="size-4" /> Check a package
          </Link>
        </div>
      </Panel>

      <Panel as="section" aria-labelledby="log-h" className="no-print flex flex-col gap-4 p-6">
        <h2 id="log-h" className="text-20 font-medium">
          Export log
        </h2>
        <p className="text-14 text-muted">When you prepared packages. Only the time, format, count and the start of the fingerprint are kept, never the content or password.</p>
        {log.length === 0 ? (
          <p className="text-14 text-muted">No packages prepared yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {log.map((l) => (
              <li key={l.at} className="flex flex-wrap items-center justify-between gap-2 py-2 text-14">
                <span className="num text-muted">{formatDate(l.at)}</span>
                <span>
                  {l.format.toUpperCase()} · {l.records} record{l.records === 1 ? "" : "s"} · {l.encrypted ? "encrypted" : "not encrypted"}
                  {l.fp && <span className="num text-muted"> · {l.fp}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
