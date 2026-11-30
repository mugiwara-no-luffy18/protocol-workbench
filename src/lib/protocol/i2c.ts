import type { I2cTxn, ParseWarning } from "./types";
import {
  detectDelim,
  formatBytes,
  hexByte,
  isBannerComment,
  normHeader,
  splitCsv,
  splitLines,
  stripTrailingComment,
} from "./hex";

const MAX_LINES = 5000;

type Rw = "r" | "w";

type Ev =
  | { k: "start" | "restart" | "stop"; line: number }
  | { k: "ackmark"; line: number; ack: boolean }
  | {
      k: "addr";
      line: number;
      addr: number;
      rw: Rw;
      ack: boolean | null;
      conflict: boolean;
      raw: number;
    }
  | { k: "data"; line: number; value: number; ack: boolean | null };

type Phase = {
  rw: Rw | null;
  addr: number | null;
  addrAck: boolean | null;
  addrConflict: boolean;
  bytes: { value: number; ack: boolean | null }[];
};

function ackOf(token: string | undefined): boolean | null {
  if (!token) return null;
  if (/^(?:ack|a)$/i.test(token)) return true;
  if (/^(?:nack|nak|n)$/i.test(token)) return false;
  return null;
}

function asRw(token: string): Rw {
  return /^r/i.test(token) ? "r" : "w";
}

function makeAddr(raw: number, rwRaw: string, ack: boolean | null, line: number): Ev {
  const rw = asRw(rwRaw);
  if (raw > 0x7f) {
    const implied: Rw = raw & 1 ? "r" : "w";
    return {
      k: "addr",
      line,
      addr: raw >> 1,
      rw,
      ack,
      conflict: implied !== rw,
      raw,
    };
  }
  return { k: "addr", line, addr: raw, rw, ack, conflict: false, raw };
}

function keyword(token: string): boolean {
  return /^(?:S|START|P|STOP|SR|RESTART|ADDR|ADDRESS|DATA|ACK|NACK|NAK|A|N|R|W|READ|WRITE)$/i.test(
    token,
  );
}

function hexByteToken(token: string): number | null {
  if (keyword(token)) return null;
  const match = token.match(/^(?:0x)?([0-9a-fA-F]{1,2})$/i);
  if (!match) return null;
  return parseInt(match[1], 16);
}

function isAckToken(token: string | undefined): boolean {
  return !!token && /^(?:ACK|NACK|NAK|A|N)$/i.test(token);
}

function parseAddrLine(line: string, lineNo: number): Ev | null {
  const match = line.match(
    /^addr(?:ess)?\s+(?:(read|write|r|w)\s*:?\s*)?(?:0x)?([0-9a-fA-F]{1,2})(?:\s+(read|write|r|w))?\s*(ack|nack|nak|a|n)?$/i,
  );
  if (!match) return null;
  const rwRaw = match[1] || match[3];
  if (!rwRaw) return null;
  return makeAddr(parseInt(match[2], 16), rwRaw, ackOf(match[4]), lineNo);
}

function parseDataLine(line: string, lineNo: number): Ev | null {
  const match = line.match(
    /^data(?:\s+(?:read|write|r|w))?\s*:?\s*(?:0x)?([0-9a-fA-F]{1,2})\s*(ack|nack|nak|a|n)?$/i,
  );
  if (!match) return null;
  return { k: "data", line: lineNo, value: parseInt(match[1], 16), ack: ackOf(match[2]) };
}

function parseControlLine(line: string, lineNo: number): Ev | null {
  if (/^(?:start(?:\s+condition)?|s)$/i.test(line)) return { k: "start", line: lineNo };
  if (/^(?:stop(?:\s+condition)?|p)$/i.test(line)) return { k: "stop", line: lineNo };
  if (/^(?:repeated\s+start|re-?start|sr)$/i.test(line)) return { k: "restart", line: lineNo };
  if (/^(?:ack|nack|nak)$/i.test(line)) return { k: "ackmark", line: lineNo, ack: ackOf(line) === true };
  return null;
}

function parseTokenLine(line: string, lineNo: number): { events: Ev[]; loose: boolean } | null {
  const tokens = line.split(/[\s,;|]+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const events: Ev[] = [];
  let i = 0;
  let known = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (/^(?:S|START)$/i.test(token)) {
      events.push({ k: "start", line: lineNo });
      i += 1;
      known += 1;
      continue;
    }
    if (/^(?:P|STOP)$/i.test(token)) {
      events.push({ k: "stop", line: lineNo });
      i += 1;
      known += 1;
      continue;
    }
    if (/^(?:SR|RESTART)$/i.test(token)) {
      events.push({ k: "restart", line: lineNo });
      i += 1;
      known += 1;
      continue;
    }
    if (isAckToken(token)) {
      events.push({ k: "ackmark", line: lineNo, ack: /^(?:ACK|A)$/i.test(token) });
      i += 1;
      known += 1;
      continue;
    }
    if (/^(?:ADDR|ADDRESS)$/i.test(token)) {
      const raw = hexByteToken(tokens[i + 1] ?? "");
      const rw = tokens[i + 2];
      if (raw === null || !rw || !/^(?:R|W|READ|WRITE)$/i.test(rw)) {
        i += 1;
        continue;
      }
      let ack: boolean | null = null;
      let step = 3;
      if (isAckToken(tokens[i + 3])) {
        ack = /^(?:ACK|A)$/i.test(tokens[i + 3]);
        step = 4;
      }
      events.push(makeAddr(raw, rw, ack, lineNo));
      i += step;
      known += 1;
      continue;
    }
    if (/^DATA$/i.test(token)) {
      const raw = hexByteToken(tokens[i + 1] ?? "");
      if (raw === null) {
        i += 1;
        continue;
      }
      let ack: boolean | null = null;
      let step = 2;
      if (isAckToken(tokens[i + 2])) {
        ack = /^(?:ACK|A)$/i.test(tokens[i + 2]);
        step = 3;
      }
      events.push({ k: "data", line: lineNo, value: raw, ack });
      i += step;
      known += 1;
      continue;
    }
    const raw = hexByteToken(token);
    if (raw !== null) {
      const next = tokens[i + 1];
      if (next && /^(?:R|W|READ|WRITE)$/i.test(next)) {
        let ack: boolean | null = null;
        let step = 2;
        if (isAckToken(tokens[i + 2])) {
          ack = /^(?:ACK|A)$/i.test(tokens[i + 2]);
          step = 3;
        }
        events.push(makeAddr(raw, next, ack, lineNo));
        i += step;
        known += 1;
        continue;
      }
      let ack: boolean | null = null;
      let step = 1;
      if (isAckToken(next)) {
        ack = /^(?:ACK|A)$/i.test(next);
        step = 2;
      }
      events.push({ k: "data", line: lineNo, value: raw, ack });
      i += step;
      known += 1;
      continue;
    }
    i += 1;
  }
  if (known === 0) return null;
  return { events, loose: known < tokens.length };
}

function lineEvents(line: string, lineNo: number): { events: Ev[]; loose: boolean } | null {
  const control = parseControlLine(line, lineNo);
  if (control) return { events: [control], loose: false };
  const addr = parseAddrLine(line, lineNo);
  if (addr) return { events: [addr], loose: false };
  const data = parseDataLine(line, lineNo);
  if (data) return { events: [data], loose: false };
  return parseTokenLine(line, lineNo);
}

function emptyPhase(): Phase {
  return { rw: null, addr: null, addrAck: null, addrConflict: false, bytes: [] };
}

function ackSummary(phases: Phase[]): string {
  const marks: boolean[] = [];
  for (const phase of phases) {
    if (phase.addrAck !== null) marks.push(phase.addrAck);
    for (const byte of phase.bytes) if (byte.ack !== null) marks.push(byte.ack);
  }
  if (marks.length === 0) return "—";
  const nacks = marks.filter((mark) => !mark).length;
  if (nacks === 0) return "ACK";
  if (nacks === 1 && marks[marks.length - 1] === false) return "ACK, end NACK";
  return `${nacks} NACK`;
}

function finalize(
  phases: Phase[],
  flags: string[],
  label: string,
  line: number,
  index: number,
): I2cTxn {
  const writeBytes = phases.filter((p) => p.rw === "w").flatMap((p) => p.bytes);
  const readBytes = phases.filter((p) => p.rw === "r").flatMap((p) => p.bytes);
  const unmarked = phases.filter((p) => p.rw === null).flatMap((p) => p.bytes);
  const addresses = [...new Set(phases.map((p) => p.addr).filter((a): a is number => a !== null))];
  let register: number | null = null;
  let writeData: number[] = [];
  if (writeBytes.length > 0) {
    register = writeBytes[0].value;
    writeData = writeBytes.slice(1).map((b) => b.value);
  } else if (unmarked.length > 0 && readBytes.length === 0) {
    register = unmarked[0].value;
    writeData = unmarked.slice(1).map((b) => b.value);
  }
  const readData = readBytes.map((b) => b.value);
  const hasW = phases.some((p) => p.rw === "w") || writeBytes.length > 0;
  const hasR = phases.some((p) => p.rw === "r") || readBytes.length > 0;
  const rw = hasW && hasR ? "w+r" : hasW ? "w" : hasR ? "r" : unmarked.length ? "w" : "unknown";
  const nextFlags = [...flags];
  if (addresses.length === 0) nextFlags.push("address missing");
  if (addresses.length > 1) nextFlags.push("address changed inside transaction");
  if (phases.some((p) => p.addrConflict)) nextFlags.push("R/W disagreed with 8-bit address LSB");
  if (phases.some((p) => p.addrAck === false)) nextFlags.push("address NACK");
  writeBytes.forEach((byte) => {
    if (byte.ack === false) nextFlags.push("data NACK");
  });
  readBytes.forEach((byte, i) => {
    if (byte.ack === false && i !== readBytes.length - 1) nextFlags.push("data NACK");
  });
  const address = addresses[0] ?? null;
  const addressText =
    addresses.length === 0
      ? "—"
      : addresses.length === 1
        ? `0x${hexByte(addresses[0])}`
        : addresses.map((a) => `0x${hexByte(a)}`).join("→");
  return {
    index,
    line,
    label,
    address,
    addressText,
    rw,
    register,
    writeData,
    readData,
    ack: ackSummary(phases),
    flags: [...new Set(nextFlags)],
  };
}

function foldEvents(
  events: Ev[],
  labels: Map<number, string>,
  warnings: ParseWarning[],
): I2cTxn[] {
  const txns: I2cTxn[] = [];
  let phases: Phase[] = [];
  let phase: Phase | null = null;
  let open = false;
  let startLine = 0;
  let flags: string[] = [];
  let label = "";
  let last: { kind: "addr" | "data"; phase: Phase; index?: number } | null = null;

  function ensure(): Phase {
    if (!phase) {
      phase = emptyPhase();
      phases.push(phase);
    }
    return phase;
  }

  function close(reason: "stop" | "eof") {
    const meaningful = phases.some((p) => p.addr !== null || p.bytes.length > 0);
    if (!meaningful) {
      phases = [];
      phase = null;
      open = false;
      flags = [];
      label = "";
      last = null;
      return;
    }
    const useFlags = reason === "stop" ? flags : [...flags, "missing STOP"];
    txns.push(finalize(phases, useFlags, label, startLine, txns.length + 1));
    phases = [];
    phase = null;
    open = false;
    flags = [];
    label = "";
    last = null;
  }

  for (const ev of events) {
    if (ev.k === "start") {
      if (open && phases.some((p) => p.addr !== null || p.bytes.length > 0)) {
        phase = emptyPhase();
        phases.push(phase);
        last = null;
        continue;
      }
      if (!open) {
        open = true;
        startLine = ev.line;
        label = labels.get(ev.line) ?? "";
        phase = emptyPhase();
        phases = [phase];
        last = null;
      }
      continue;
    }
    if (ev.k === "restart") {
      if (!open) {
        warnings.push({ line: ev.line, message: "RESTART without START" });
        open = true;
        startLine = ev.line;
        label = labels.get(ev.line) ?? "";
        phases = [];
      }
      phase = emptyPhase();
      phases.push(phase);
      last = null;
      continue;
    }
    if (ev.k === "stop") {
      if (!open) {
        warnings.push({ line: ev.line, message: "STOP without START" });
        continue;
      }
      close("stop");
      continue;
    }
    if (ev.k === "ackmark") {
      if (!last) {
        warnings.push({ line: ev.line, message: "ACK/NACK with no byte before it" });
        continue;
      }
      if (last.kind === "addr") {
        if (last.phase.addrAck === null) last.phase.addrAck = ev.ack;
      } else if (last.index !== undefined) {
        const byte = last.phase.bytes[last.index];
        if (byte && byte.ack === null) byte.ack = ev.ack;
      }
      continue;
    }
    if (!open) {
      open = true;
      startLine = ev.line;
      label = labels.get(ev.line) ?? label;
      flags = [`${ev.k === "addr" ? "address" : "data"} without START`];
      phase = emptyPhase();
      phases = [phase];
    }
    const current = ensure();
    if (ev.k === "addr") {
      current.addr = ev.addr;
      current.rw = ev.rw;
      current.addrAck = ev.ack;
      current.addrConflict = ev.conflict;
      if (ev.raw > 0x7f) {
        flags.push(`8-bit address 0x${hexByte(ev.raw)} read as 7-bit 0x${hexByte(ev.addr)}`);
      }
      last = { kind: "addr", phase: current };
      continue;
    }
    if (ev.k !== "data") continue;
    current.bytes.push({ value: ev.value, ack: ev.ack });
    last = { kind: "data", phase: current, index: current.bytes.length - 1 };
  }
  if (open) close("eof");
  return txns;
}

type CsvRow = {
  line: number;
  packet: string | null;
  addr: number | null;
  rw: Rw | null;
  data: number | null;
  ack: boolean | null;
};

function parseI2cCsv(text: string): { txns: I2cTxn[]; warnings: ParseWarning[] } | null {
  const lines = splitLines(text);
  let headerIndex = -1;
  let delim: "," | ";" | "\t" = ",";
  let headers: string[] = [];
  for (let i = 0; i < lines.length && i < 30; i += 1) {
    const raw = lines[i].trim();
    if (!raw || isBannerComment(raw) !== null) continue;
    if (!/[,\t;]/.test(raw)) return null;
    delim = detectDelim(raw);
    headers = splitCsv(raw, delim).map(normHeader);
    const hasDir = headers.includes("readwrite") || headers.includes("rw") || headers.includes("dir");
    const hasData = headers.includes("data") || headers.includes("byte") || headers.includes("value");
    const hasAddr = headers.includes("address") || headers.includes("addr");
    const hasAck = headers.includes("ack") || headers.includes("acknak") || headers.includes("acknack");
    if ((hasDir && (hasData || hasAck)) || (hasAddr && (hasData || hasDir))) {
      headerIndex = i;
      break;
    }
    return null;
  }
  if (headerIndex < 0) return null;
  const at = (names: string[]) => headers.findIndex((h) => names.includes(h));
  const packetI = at(["packetid", "packet", "txn", "transaction"]);
  const addrI = at(["address", "addr"]);
  const dataI = at(["data", "byte", "value"]);
  const rwI = at(["readwrite", "rw", "dir", "direction"]);
  const ackI = at(["ack", "acknak", "acknack", "nak"]);
  const rows: CsvRow[] = [];
  const warnings: ParseWarning[] = [];
  for (let i = headerIndex + 1; i < lines.length && i < MAX_LINES; i += 1) {
    const raw = lines[i].trim();
    if (!raw || isBannerComment(raw) !== null) continue;
    const cells = splitCsv(raw, delim);
    const rwCell = rwI >= 0 ? (cells[rwI] ?? "") : "";
    const rw: Rw | null = /^r/i.test(rwCell) ? "r" : /^w/i.test(rwCell) ? "w" : null;
    const dataCell = dataI >= 0 ? (cells[dataI] ?? "").replace(/^0x/i, "") : "";
    let data: number | null = null;
    if (dataCell) {
      if (/^[0-9a-fA-F]{1,2}$/.test(dataCell)) data = parseInt(dataCell, 16);
      else warnings.push({ line: i + 1, message: `CSV data is not a byte: ${cells[dataI]}` });
    }
    const addrCell = addrI >= 0 ? (cells[addrI] ?? "").replace(/^0x/i, "") : "";
    let addr: number | null = null;
    if (addrCell && /^[0-9a-fA-F]{1,2}$/.test(addrCell)) {
      const rawAddr = parseInt(addrCell, 16);
      addr = rawAddr > 0x7f ? rawAddr >> 1 : rawAddr;
    }
    const ackCell = ackI >= 0 ? (cells[ackI] ?? "") : "";
    const ack = ackCell ? ackOf(ackCell) ?? (/^nack|nak|false|0$/i.test(ackCell) ? false : null) : null;
    rows.push({
      line: i + 1,
      packet: packetI >= 0 ? (cells[packetI] ?? "") : null,
      addr,
      rw,
      data,
      ack: ackCell ? ack : null,
    });
  }
  if (packetI < 0) {
    warnings.push({
      message: "No packet id column; a read followed by a write starts a new transaction",
    });
  }
  const groups: CsvRow[][] = [];
  let current: CsvRow[] = [];
  let packet: string | null = null;
  for (const row of rows) {
    if (row.packet !== null) {
      if (current.length > 0 && row.packet !== packet) {
        groups.push(current);
        current = [];
      }
      packet = row.packet;
      current.push(row);
      continue;
    }
    const prev = current[current.length - 1];
    if (prev && prev.rw === "r" && row.rw === "w") {
      groups.push(current);
      current = [];
    }
    current.push(row);
  }
  if (current.length) groups.push(current);
  const txns = groups.map((group, index) => {
    const events: Ev[] = [];
    const line = group[0]?.line ?? 1;
    events.push({ k: "start", line });
    let phaseRw: Rw | null = null;
    for (const row of group) {
      if (row.rw && row.rw !== phaseRw) {
        if (phaseRw) events.push({ k: "restart", line: row.line });
        if (row.addr !== null) {
          events.push({
            k: "addr",
            line: row.line,
            addr: row.addr,
            rw: row.rw,
            ack: row.data === null ? row.ack : null,
            conflict: false,
            raw: row.addr,
          });
        }
        phaseRw = row.rw;
      } else if (phaseRw === null && row.addr !== null && row.rw) {
        events.push({
          k: "addr",
          line: row.line,
          addr: row.addr,
          rw: row.rw,
          ack: row.data === null ? row.ack : null,
          conflict: false,
          raw: row.addr,
        });
        phaseRw = row.rw;
      }
      if (row.data !== null) {
        events.push({ k: "data", line: row.line, value: row.data, ack: row.ack });
      }
    }
    events.push({ k: "stop", line: group[group.length - 1]?.line ?? line });
    const labels = new Map<number, string>();
    const folded = foldEvents(events, labels, warnings);
    const txn = folded[0];
    if (!txn) {
      return finalize([], ["empty row group"], "", line, index + 1);
    }
    return { ...txn, index: index + 1, line };
  });
  if (addrI < 0) {
    warnings.push({ message: "No address column; register is the first write byte only" });
  }
  return { txns, warnings };
}

export function parseI2c(text: string): { txns: I2cTxn[]; warnings: ParseWarning[] } {
  try {
    const csv = parseI2cCsv(text);
    if (csv) return csv;
    const lines = splitLines(text);
    const warnings: ParseWarning[] = [];
    const events: Ev[] = [];
    const labels = new Map<number, string>();
    let pending = "";
    const limit = Math.min(lines.length, MAX_LINES);
    if (lines.length > MAX_LINES) warnings.push({ message: `Only the first ${MAX_LINES} lines were parsed` });
    for (let i = 0; i < limit; i += 1) {
      const original = lines[i];
      const comment = isBannerComment(original);
      if (comment !== null) {
        if (comment && comment.length <= 48 && !/synthetic/i.test(comment)) pending = comment;
        continue;
      }
      if (original.trim() === "") continue;
      const line = stripTrailingComment(original);
      const parsed = lineEvents(line, i + 1);
      if (!parsed) {
        warnings.push({ line: i + 1, message: "Unparsed line" });
        continue;
      }
      if (parsed.loose) warnings.push({ line: i + 1, message: "Some tokens on this line were ignored" });
      if (pending && parsed.events.some((ev) => ev.k === "start" || ev.k === "addr" || ev.k === "data")) {
        labels.set(i + 1, pending);
        pending = "";
      }
      events.push(...parsed.events);
    }
    const txns = foldEvents(events, labels, warnings);
    if (events.length === 0 && warnings.length > 0) {
      warnings.unshift({ message: "No I2C markers found (START, ADDR, DATA, STOP)" });
    }
    return { txns, warnings };
  } catch {
    return {
      txns: [],
      warnings: [{ message: "I2C parser hit an unexpected input and stopped cleanly" }],
    };
  }
}

export function i2cWritePreview(txn: I2cTxn): string {
  return formatBytes(txn.writeData);
}
