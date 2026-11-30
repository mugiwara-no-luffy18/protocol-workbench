import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { decode } from "@/lib/protocol/decode";
import { toCsv, toJson } from "@/lib/protocol/export";
import { formatBytes, hexByte } from "@/lib/protocol/hex";
import { SAMPLES } from "@/lib/protocol/samples";
import { flipSpiBytes } from "@/lib/protocol/spi";
import { generateStub } from "@/lib/protocol/stub";
import type { BitOrder, CanFrame, I2cTxn, ParseWarning, Protocol, SpiMode, SpiTxn } from "@/lib/protocol/types";
import { cn } from "@/lib/utils";

const PROTOCOLS: { id: Protocol; label: string; hint: string }[] = [
  { id: "can", label: "CAN", hint: "11-bit and 29-bit IDs, DLC, RTR" },
  { id: "i2c", label: "I2C", hint: "Start/stop, 7-bit address, register groups" },
  { id: "spi", label: "SPI", hint: "CS frames, MOSI/MISO, mode and bit order" },
];

type Tone = "ok" | "warn" | "err" | "idle";

const TONE_CLASS: Record<Tone, string> = {
  ok: "border-ok/40 bg-ok/10 text-ok",
  warn: "border-warn/40 bg-warn/10 text-warn",
  err: "border-err/40 bg-err/10 text-err",
  idle: "border-border bg-elevated text-muted",
};

const DOT_CLASS: Record<Tone, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  err: "bg-err",
  idle: "bg-subtle",
};

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "true");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

function markClass(flags: string[]): string {
  if (flags.some((flag) => /invalid|NACK|exceeds|mismatch/i.test(flag) && !flag.startsWith("truncated"))) {
    if (flags.some((flag) => /invalid|exceeds|address NACK/i.test(flag))) return "mark-err";
  }
  if (flags.length > 0) return "mark-warn";
  return "";
}

function flagNotes(protocol: Protocol, can: CanFrame[], i2c: I2cTxn[], spi: SpiTxn[]): ParseWarning[] {
  if (protocol === "can") {
    return can.flatMap((frame) =>
      frame.flags.map((flag) => ({ line: frame.line, message: `${frame.idHex}: ${flag}` })),
    );
  }
  if (protocol === "i2c") {
    return i2c.flatMap((txn) =>
      txn.flags.map((flag) => ({ line: txn.line, message: `Txn ${txn.index}: ${flag}` })),
    );
  }
  return spi.flatMap((txn) =>
    txn.flags.map((flag) => ({ line: txn.line, message: `Txn ${txn.index}: ${flag}` })),
  );
}

export function Workbench() {
  const [text, setText] = useState(SAMPLES[0].text);
  const [protocol, setProtocol] = useState<Protocol>("can");
  const [locked, setLocked] = useState(false);
  const [spiMode, setSpiMode] = useState<SpiMode>(0);
  const [bitOrder, setBitOrder] = useState<BitOrder>("msb");
  const [spiTouched, setSpiTouched] = useState(false);
  const [stubOpen, setStubOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stubRef = useRef<HTMLElement>(null);
  const copyTimer = useRef<number | null>(null);

  const parsed = useMemo(() => decode(text, protocol), [text, protocol]);

  useEffect(() => {
    if (locked) return;
    if (parsed.detection.confident && parsed.detection.protocol) {
      setProtocol(parsed.detection.protocol);
    }
  }, [locked, parsed.detection.confident, parsed.detection.protocol]);

  useEffect(() => {
    if (spiTouched) return;
    setSpiMode(parsed.spiMeta.mode ?? 0);
    setBitOrder(parsed.spiMeta.bitOrder ?? "msb");
  }, [spiTouched, parsed.spiMeta.mode, parsed.spiMeta.bitOrder]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const flip = protocol === "spi" && bitOrder !== (parsed.spiMeta.bitOrder ?? "msb");
  const spiRows = useMemo(() => (flip ? flipSpiBytes(parsed.spi) : parsed.spi), [flip, parsed.spi]);
  const notes = useMemo(
    () => flagNotes(protocol, parsed.can, parsed.i2c, spiRows),
    [protocol, parsed.can, parsed.i2c, spiRows],
  );
  const issues = [...parsed.warnings, ...notes];
  const rowCount = protocol === "can" ? parsed.can.length : protocol === "i2c" ? parsed.i2c.length : spiRows.length;
  const trimmed = text.trim();
  const tone: Tone = !trimmed ? "idle" : rowCount === 0 ? "err" : issues.length > 0 ? "warn" : "ok";
  const toneLabel =
    tone === "idle" ? "READY" : tone === "err" ? "NO FRAMES" : tone === "warn" ? "WARN" : "PARSED";
  const active = PROTOCOLS.find((item) => item.id === protocol) ?? PROTOCOLS[0];
  const detected = parsed.detection.protocol;
  const showDetect = Boolean(trimmed && locked && parsed.detection.confident && detected && detected !== protocol);

  const stub = useMemo(
    () =>
      generateStub({
        protocol,
        can: parsed.can,
        i2c: parsed.i2c,
        spi: spiRows,
        spiMode,
        bitOrder,
      }),
    [protocol, parsed.can, parsed.i2c, spiRows, spiMode, bitOrder],
  );

  function flash(key: string) {
    setCopied(key);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      setCopied((current) => (current === key ? null : current));
    }, 1400);
  }

  function loadSample(id: Protocol) {
    const sample = SAMPLES.find((item) => item.id === id);
    if (!sample) return;
    setText(sample.text);
    setProtocol(id);
    setLocked(false);
    setSpiTouched(false);
    setFileNote(null);
    setStubOpen(false);
  }

  function onFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      let next = String(reader.result ?? "").replace(/^\uFEFF/, "");
      if (next.length > 1_000_000) {
        next = next.slice(0, 1_000_000);
        setFileNote("Large file — kept the first 1 MB.");
      } else setFileNote(file.name);
      setText(next);
      setLocked(false);
      setSpiTouched(false);
      setStubOpen(false);
    };
    reader.onerror = () => setFileNote("Could not read that file.");
    reader.readAsText(file);
  }

  async function onCopy(key: string, value: string) {
    const ok = await copyText(value);
    flash(ok ? key : "fail");
    if (key === "c") setStubOpen(true);
  }

  const csv = toCsv(protocol, parsed.can, parsed.i2c, spiRows);
  const json = toJson(protocol, parsed.can, parsed.i2c, spiRows, issues);
  const synthetic = /synthetic/i.test(text);

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-10 border-b border-border bg-bg">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <div className="mr-auto min-w-0">
            <p className="font-mono text-xs tracking-widest text-muted">FIRMWARE BRING-UP</p>
            <h1 className="text-xl font-medium tracking-tight">Protocol Workbench</h1>
          </div>
          <div role="tablist" aria-label="Protocol" className="flex w-full gap-2 sm:w-auto">
            {PROTOCOLS.map((item) => {
              const selected = item.id === protocol;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`tab-${item.id}`}
                  aria-selected={selected}
                  aria-controls="decode-panel"
                  className={cn(
                    "press min-h-11 flex-1 rounded-lg border px-3 font-mono text-sm sm:flex-none",
                    selected
                      ? "border-transparent bg-accent text-accent-fg"
                      : "border-border bg-transparent text-fg",
                  )}
                  onClick={() => {
                    setProtocol(item.id);
                    setLocked(true);
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={cn(
              "press min-h-11 rounded-lg border px-3 font-mono text-sm",
              locked ? "border-border text-muted" : "border-transparent bg-elevated text-fg",
            )}
            onClick={() => setLocked(false)}
            aria-pressed={!locked}
          >
            {locked ? "Manual" : "Auto"}
          </button>
          <p
            role="status"
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 font-mono text-xs tracking-wide",
              TONE_CLASS[tone],
            )}
          >
            <span className={cn("size-2 rounded-full", DOT_CLASS[tone])} aria-hidden="true" />
            {toneLabel}
            {trimmed && rowCount > 0 ? ` · ${rowCount}` : ""}
          </p>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-4 px-4 py-4 lg:grid-cols-3">
        <section
          id="decode-panel"
          role="tabpanel"
          aria-labelledby={`tab-${protocol}`}
          className="order-1 min-w-0 rounded-3xl border border-border bg-surface p-4 lg:order-2 lg:col-span-2"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-medium tracking-tight">Decode</h2>
              <p className="text-sm text-muted">{active.hint}</p>
            </div>
            {synthetic ? (
              <p className="font-mono text-xs tracking-wide text-muted">SYNTHETIC SAMPLE</p>
            ) : null}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {SAMPLES.map((sample) => {
              const on = text === sample.text;
              return (
                <button
                  key={sample.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => loadSample(sample.id)}
                  className={cn(
                    "press min-h-11 rounded-lg border px-3 text-sm whitespace-nowrap",
                    on ? "border-fg bg-elevated text-fg" : "border-border text-muted",
                  )}
                >
                  {sample.title}
                </button>
              );
            })}
          </div>

          {showDetect && detected ? (
            <p className="mt-3 text-sm text-muted">
              This dump looks like {detected.toUpperCase()}.{" "}
              <button
                type="button"
                className="font-medium text-fg underline-offset-2 hover:underline"
                onClick={() => {
                  setProtocol(detected);
                  setLocked(false);
                }}
              >
                Switch to {detected.toUpperCase()}
              </button>
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2 font-mono text-xs text-muted">
            {protocol === "can" ? (
              <>
                <Count label="ext" value={parsed.can.filter((frame) => frame.ide === "ext").length} />
                <Count label="RTR" value={parsed.can.filter((frame) => frame.rtr).length} />
                <Count
                  label="flagged"
                  value={parsed.can.filter((frame) => frame.flags.length > 0).length}
                />
              </>
            ) : null}
            {protocol === "i2c" ? (
              <Count
                label="addrs"
                value={new Set(parsed.i2c.map((txn) => txn.addressText).filter((a) => a !== "—")).size}
              />
            ) : null}
            {protocol === "spi" ? (
              <span className="inline-flex min-h-8 items-center">
                Mode {spiMode} · {bitOrder.toUpperCase()}
                {flip ? " · bits reversed" : ""}
              </span>
            ) : null}
            <span className="inline-flex min-h-8 items-center">
              {issues.length === 0 ? "No warnings" : `${issues.length} warning${issues.length === 1 ? "" : "s"}`}
            </span>
          </div>

          {protocol === "spi" ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm text-muted">
                SPI mode
                <select
                  aria-label="SPI mode"
                  className="min-h-11 rounded-lg border border-border bg-elevated px-3 font-mono text-sm text-fg"
                  value={spiMode}
                  onChange={(event) => {
                    setSpiTouched(true);
                    setSpiMode(Number(event.target.value) as SpiMode);
                  }}
                >
                  <option value={0}>Mode 0 · CPOL 0 CPHA 0</option>
                  <option value={1}>Mode 1 · CPOL 0 CPHA 1</option>
                  <option value={2}>Mode 2 · CPOL 1 CPHA 0</option>
                  <option value={3}>Mode 3 · CPOL 1 CPHA 1</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm text-muted">
                Bit order
                <select
                  aria-label="SPI bit order"
                  className="min-h-11 rounded-lg border border-border bg-elevated px-3 font-mono text-sm text-fg"
                  value={bitOrder}
                  onChange={(event) => {
                    setSpiTouched(true);
                    setBitOrder(event.target.value as BitOrder);
                  }}
                >
                  <option value="msb">MSB first</option>
                  <option value="lsb">LSB first</option>
                </select>
              </label>
              <p className="text-sm text-muted sm:col-span-2">
                LSB reverses bits in each byte only when it disagrees with the dump. Mode sets CPOL/CPHA in the stub.
              </p>
            </div>
          ) : null}

          <div className="mt-4 overflow-x-auto">
            {protocol === "can" ? <CanTable frames={parsed.can} empty={!trimmed} /> : null}
            {protocol === "i2c" ? <I2cTable txns={parsed.i2c} empty={!trimmed} /> : null}
            {protocol === "spi" ? <SpiTable txns={spiRows} empty={!trimmed} /> : null}
          </div>
          {protocol === "i2c" && parsed.i2c.length > 0 ? (
            <p className="mt-2 text-sm text-muted">Reg is the first byte written — a typical 8-bit register pointer.</p>
          ) : null}

          {issues.length > 0 ? (
            <ul className="mt-4 grid gap-1 text-sm">
              {issues.slice(0, 6).map((issue, index) => (
                <li key={`${issue.line ?? "x"}-${index}`} className="text-warn">
                  {issue.line ? `Line ${issue.line}: ` : ""}
                  {issue.message}
                </li>
              ))}
              {issues.length > 6 ? (
                <li className="text-muted">{issues.length - 6} more warnings</li>
              ) : null}
            </ul>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => onCopy("csv", csv)} disabled={rowCount === 0}>
              <Copy className="size-4" aria-hidden="true" />
              {copied === "csv" ? "Copied" : "Copy CSV"}
            </Button>
            <Button
              variant="ghost"
              onClick={() => download(`protocol-workbench-${protocol}.csv`, csv, "text/csv")}
              disabled={rowCount === 0}
            >
              <Download className="size-4" aria-hidden="true" />
              CSV
            </Button>
            <Button variant="quiet" onClick={() => onCopy("json", json)} disabled={rowCount === 0}>
              <Copy className="size-4" aria-hidden="true" />
              {copied === "json" ? "Copied" : "Copy JSON"}
            </Button>
            <Button
              variant="ghost"
              onClick={() => download(`protocol-workbench-${protocol}.json`, json, "application/json")}
              disabled={rowCount === 0}
            >
              <Download className="size-4" aria-hidden="true" />
              JSON
            </Button>
            <Button variant="primary" onClick={() => setStubOpen((open) => !open)} disabled={rowCount === 0}>
              {stubOpen ? "Hide STM32 stub" : "Generate STM32 HAL C stub"}
            </Button>
          </div>
          {copied === "fail" ? <p className="mt-2 text-sm text-err">Copy failed in this browser.</p> : null}

          {stubOpen ? (
            <section ref={stubRef} className="mt-4 rounded-xl border border-border bg-bg p-3" aria-label="STM32 stub">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted">Starting stub, not production firmware.</p>
                <div className="flex gap-2">
                  <Button variant="quiet" onClick={() => onCopy("c", stub)}>
                    <Copy className="size-4" aria-hidden="true" />
                    {copied === "c" ? "Copied" : "Copy C"}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => download(`protocol-workbench-${protocol}.c`, stub, "text/x-csrc")}
                  >
                    <Download className="size-4" aria-hidden="true" />
                    .c
                  </Button>
                </div>
              </div>
              <pre className="mt-3 max-h-96 overflow-auto font-mono text-xs leading-5 text-fg">{stub}</pre>
            </section>
          ) : null}
        </section>

        <section className="order-2 rounded-3xl border border-border bg-surface p-4 lg:order-1">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-medium tracking-tight">Capture</h2>
            {fileNote ? <p className="truncate font-mono text-xs text-muted">{fileNote}</p> : null}
          </div>
          <label htmlFor="dump" className="mt-1 block text-sm text-muted">
            Paste a hex dump, or upload .txt, .log, or .csv.
          </label>
          <textarea
            id="dump"
            value={text}
            spellCheck={false}
            onChange={(event) => {
              setText(event.target.value);
              setFileNote(null);
            }}
            className="mt-3 min-h-48 w-full resize-y rounded-lg border border-border bg-elevated p-3 font-mono text-sm leading-5 text-fg"
            placeholder="(1701234567.123456) can0 123#DEADBEEF"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" aria-hidden="true" />
              Upload
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setText("");
                setFileNote(null);
                setStubOpen(false);
              }}
            >
              Clear
            </Button>
            <input
              ref={fileRef}
              className="sr-only"
              type="file"
              accept=".txt,.log,.csv,.hex,text/plain"
              aria-label="Upload capture"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) onFile(file);
                event.target.value = "";
              }}
            />
          </div>
          <p className="mt-3 text-sm text-muted">
            candump (`123#DEADBEEF`, `id [dlc] bytes`), I2C START/ADDR/DATA/STOP or `S … P`, SPI CS + MOSI/MISO, or CSV.
            Messy lines are warned, not crashed.
          </p>
        </section>
      </main>
    </div>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <span className="inline-flex min-h-8 items-center">
      {value} {label}
    </span>
  );
}

function EmptyRow({ cols, empty }: { cols: number; empty: boolean }) {
  return (
    <tr>
      <td colSpan={cols} className="px-3 py-6 text-center font-sans text-sm text-muted">
        {empty ? "Paste a dump or load a sample." : "No frames decoded. Check the warnings or switch protocol."}
      </td>
    </tr>
  );
}

function CanTable({ frames, empty }: { frames: CanFrame[]; empty: boolean }) {
  return (
    <table className="w-max min-w-full border-collapse text-left font-mono text-sm">
      <caption className="sr-only">Decoded CAN frames</caption>
      <thead>
        <tr className="border-b border-border font-sans text-xs tracking-wide text-muted">
          {["Time", "Bus", "ID", "IDE", "RTR", "DLC", "Data", "ASCII", "Flags"].map((heading) => (
            <th key={heading} className="px-3 py-2 font-medium whitespace-nowrap">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {frames.length === 0 ? <EmptyRow cols={9} empty={empty} /> : null}
        {frames.map((frame) => (
          <tr key={`${frame.line}-${frame.idHex}-${frame.time}`} className={cn("border-b border-border", markClass(frame.flags))}>
            <td className="px-3 py-2 whitespace-nowrap text-muted">{frame.time}</td>
            <td className="px-3 py-2 whitespace-nowrap">{frame.bus}</td>
            <td className="px-3 py-2 whitespace-nowrap text-fg">{frame.idHex}</td>
            <td className="px-3 py-2 whitespace-nowrap">{frame.ide.toUpperCase()}</td>
            <td className="px-3 py-2 whitespace-nowrap">{frame.rtr ? "yes" : "—"}</td>
            <td className="px-3 py-2 whitespace-nowrap">{frame.dlc}</td>
            <td className="px-3 py-2 whitespace-nowrap">{formatBytes(frame.data)}</td>
            <td className="px-3 py-2 whitespace-nowrap">{frame.ascii}</td>
            <td className={cn("px-3 py-2 whitespace-nowrap", frame.flags.length ? "text-warn" : "text-muted")}>
              {frame.flags.join(", ") || "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function I2cTable({ txns, empty }: { txns: I2cTxn[]; empty: boolean }) {
  return (
    <table className="w-max min-w-full border-collapse text-left font-mono text-sm">
      <caption className="sr-only">Decoded I2C transactions</caption>
      <thead>
        <tr className="border-b border-border font-sans text-xs tracking-wide text-muted">
          {["#", "Label", "Addr", "Dir", "Reg", "Write", "Read", "ACK", "Flags"].map((heading) => (
            <th key={heading} className="px-3 py-2 font-medium whitespace-nowrap">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {txns.length === 0 ? <EmptyRow cols={9} empty={empty} /> : null}
        {txns.map((txn) => (
          <tr key={`${txn.index}-${txn.line}`} className={cn("border-b border-border", markClass(txn.flags))}>
            <td className="px-3 py-2 whitespace-nowrap">{txn.index}</td>
            <td className="px-3 py-2 whitespace-nowrap font-sans text-fg">{txn.label || "—"}</td>
            <td className="px-3 py-2 whitespace-nowrap">{txn.addressText}</td>
            <td className="px-3 py-2 whitespace-nowrap">{txn.rw}</td>
            <td className="px-3 py-2 whitespace-nowrap">{txn.register === null ? "—" : `0x${hexByte(txn.register)}`}</td>
            <td className="px-3 py-2 whitespace-nowrap">{formatBytes(txn.writeData)}</td>
            <td className="px-3 py-2 whitespace-nowrap">{formatBytes(txn.readData)}</td>
            <td className="px-3 py-2 whitespace-nowrap">{txn.ack}</td>
            <td className={cn("px-3 py-2 whitespace-nowrap", txn.flags.length ? "text-warn" : "text-muted")}>
              {txn.flags.join(", ") || "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SpiTable({ txns, empty }: { txns: SpiTxn[]; empty: boolean }) {
  return (
    <table className="w-max min-w-full border-collapse text-left font-mono text-sm">
      <caption className="sr-only">Decoded SPI transactions</caption>
      <thead>
        <tr className="border-b border-border font-sans text-xs tracking-wide text-muted">
          {["#", "Label", "Len", "MOSI", "MISO", "Flags"].map((heading) => (
            <th key={heading} className="px-3 py-2 font-medium whitespace-nowrap">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {txns.length === 0 ? <EmptyRow cols={6} empty={empty} /> : null}
        {txns.map((txn) => (
          <tr key={`${txn.index}-${txn.line}`} className={cn("border-b border-border", markClass(txn.flags))}>
            <td className="px-3 py-2 whitespace-nowrap">{txn.index}</td>
            <td className="px-3 py-2 whitespace-nowrap font-sans text-fg">{txn.label || "—"}</td>
            <td className="px-3 py-2 whitespace-nowrap">{Math.max(txn.mosi.length, txn.miso.length)}</td>
            <td className="px-3 py-2 whitespace-nowrap">{formatBytes(txn.mosi)}</td>
            <td className="px-3 py-2 whitespace-nowrap">{formatBytes(txn.miso)}</td>
            <td className={cn("px-3 py-2 whitespace-nowrap", txn.flags.length ? "text-warn" : "text-muted")}>
              {txn.flags.join(", ") || "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
