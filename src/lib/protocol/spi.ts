import type { BitOrder, ParseWarning, SpiMeta, SpiMode, SpiTxn } from "./types";
import {
  detectDelim,
  isBannerComment,
  normHeader,
  parseHexList,
  reverseByte,
  splitCsv,
  splitLines,
  stripTrailingComment,
} from "./hex";

const MAX_LINES = 5000;

type Acc = {
  line: number;
  label: string;
  mosi: number[];
  miso: number[];
  flags: string[];
  framed: boolean;
};

function asMode(value: string): SpiMode | null {
  if (value === "0" || value === "1" || value === "2" || value === "3") {
    return Number(value) as SpiMode;
  }
  return null;
}

export function readSpiMeta(text: string): SpiMeta {
  const modeMatch = text.match(/\b(?:spi\s*)?mode\s*[:=]?\s*([0-3])\b/i);
  const bitMatch =
    text.match(/\bbit\s*order\s*[:=]?\s*(msb|lsb)\b/i) || text.match(/\b(msb|lsb)\s*first\b/i);
  return {
    mode: modeMatch ? asMode(modeMatch[1]) : null,
    bitOrder: bitMatch ? (bitMatch[1].toLowerCase() as BitOrder) : null,
  };
}

export function flipSpiBytes(txns: SpiTxn[]): SpiTxn[] {
  return txns.map((txn) => ({
    ...txn,
    mosi: txn.mosi.map(reverseByte),
    miso: txn.miso.map(reverseByte),
  }));
}

function pushBytes(target: number[], raw: string, flags: string[]) {
  const parsed = parseHexList(raw);
  if (parsed.odd) flags.push("odd nibble, last dropped");
  if (parsed.bad.length) flags.push(`invalid hex: ${parsed.bad.slice(0, 3).join(" ")}`);
  target.push(...parsed.bytes);
}

function isAssert(word: string): boolean | null {
  if (/^(?:low|fall|falling|assert|asserted|active|0)$/i.test(word)) return true;
  if (/^(?:high|rise|rising|deassert|deasserted|inactive|idle|1)$/i.test(word)) return false;
  return null;
}

function parseSpiCsv(text: string): { txns: SpiTxn[]; warnings: ParseWarning[] } | null {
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
    if (headers.includes("mosi") || headers.includes("miso")) {
      headerIndex = i;
      break;
    }
    return null;
  }
  if (headerIndex < 0) return null;
  const at = (names: string[]) => headers.findIndex((h) => names.includes(h));
  const csI = at(["cs", "ss", "nss", "csel"]);
  const mosiI = at(["mosi", "mo", "simo"]);
  const misoI = at(["miso", "mi", "somi"]);
  const warnings: ParseWarning[] = [];
  const txns: SpiTxn[] = [];
  let acc: Acc | null = null;
  let sawCs = false;

  function flush() {
    if (!acc) return;
    if (acc.mosi.length === 0 && acc.miso.length === 0) {
      acc = null;
      return;
    }
    if (acc.mosi.length && acc.miso.length && acc.mosi.length !== acc.miso.length) {
      acc.flags.push("MOSI/MISO length mismatch");
    }
    if (!acc.framed) acc.flags.push("no CS edge");
    txns.push({
      index: txns.length + 1,
      line: acc.line,
      label: acc.label,
      mosi: acc.mosi,
      miso: acc.miso,
      flags: [...new Set(acc.flags)],
    });
    acc = null;
  }

  for (let i = headerIndex + 1; i < lines.length && i < MAX_LINES; i += 1) {
    const raw = lines[i].trim();
    if (!raw || isBannerComment(raw) !== null) continue;
    const cells = splitCsv(raw, delim);
    const csCell = csI >= 0 ? (cells[csI] ?? "").trim() : "";
    if (csCell) sawCs = true;
    const asserted = csCell ? isAssert(csCell) : null;
    if (asserted === false) {
      flush();
      continue;
    }
    if (!acc) {
      acc = { line: i + 1, label: "", mosi: [], miso: [], flags: [], framed: csI >= 0 };
    }
    if (mosiI >= 0 && cells[mosiI]) pushBytes(acc.mosi, cells[mosiI], acc.flags);
    if (misoI >= 0 && cells[misoI]) pushBytes(acc.miso, cells[misoI], acc.flags);
  }
  flush();
  if (csI < 0 || !sawCs) {
    warnings.push({ message: "No CS column; bytes grouped as one transfer" });
  }
  return { txns, warnings };
}

export function parseSpi(text: string): { txns: SpiTxn[]; warnings: ParseWarning[] } {
  try {
    const csv = parseSpiCsv(text);
    if (csv) return csv;
    const lines = splitLines(text);
    const warnings: ParseWarning[] = [];
    const txns: SpiTxn[] = [];
    let acc: Acc | null = null;
    let csOpen = false;
    let pending = "";
    const limit = Math.min(lines.length, MAX_LINES);
    if (lines.length > MAX_LINES) warnings.push({ message: `Only the first ${MAX_LINES} lines were parsed` });

    function flush() {
      if (!acc) return;
      if (acc.mosi.length === 0 && acc.miso.length === 0) {
        acc = null;
        return;
      }
      if (acc.mosi.length && acc.miso.length && acc.mosi.length !== acc.miso.length) {
        acc.flags.push("MOSI/MISO length mismatch");
      }
      if (!acc.framed) acc.flags.push("no CS edge");
      txns.push({
        index: txns.length + 1,
        line: acc.line,
        label: acc.label,
        mosi: acc.mosi,
        miso: acc.miso,
        flags: [...new Set(acc.flags)],
      });
      acc = null;
    }

    function ensure(lineNo: number): Acc {
      if (!acc) {
        acc = {
          line: lineNo,
          label: pending,
          mosi: [],
          miso: [],
          flags: [],
          framed: csOpen,
        };
        pending = "";
      } else if (csOpen) acc.framed = true;
      return acc;
    }

    for (let i = 0; i < limit; i += 1) {
      const original = lines[i];
      const comment = isBannerComment(original);
      if (comment !== null) {
        if (comment && comment.length <= 48 && !/synthetic/i.test(comment)) pending = comment;
        continue;
      }
      if (original.trim() === "") {
        if (!csOpen) flush();
        continue;
      }
      const line = stripTrailingComment(original);
      const cs = line.match(/^(?:cs|ss|nss|csel)\s*[:=]?\s*([A-Za-z0-9]+)$/i);
      if (cs) {
        const asserted = isAssert(cs[1]);
        if (asserted === null) {
          warnings.push({ line: i + 1, message: "Unparsed CS line" });
          continue;
        }
        if (asserted) {
          const open = acc as Acc | null;
          if (open && (open.mosi.length || open.miso.length)) flush();
          csOpen = true;
          const framed = ensure(i + 1);
          framed.framed = true;
        } else {
          const open = acc as Acc | null;
          if (open) open.framed = true;
          csOpen = false;
          flush();
        }
        continue;
      }
      const both = line.match(/^mosi\s*:?\s*(.+?)\s*(?:\||\/{1,2})\s*miso\s*:?\s*(.+)$/i);
      if (both) {
        const current = ensure(i + 1);
        pushBytes(current.mosi, both[1], current.flags);
        pushBytes(current.miso, both[2], current.flags);
        if (!csOpen) flush();
        continue;
      }
      const mosi = line.match(/^(?:mosi|mo|simo)\s*:?\s*(.*)$/i);
      if (mosi) {
        const current = ensure(i + 1);
        if (mosi[1].trim()) pushBytes(current.mosi, mosi[1], current.flags);
        continue;
      }
      const miso = line.match(/^(?:miso|mi|somi)\s*:?\s*(.*)$/i);
      if (miso) {
        const current = ensure(i + 1);
        if (miso[1].trim()) pushBytes(current.miso, miso[1], current.flags);
        continue;
      }
      if (/^(?:mode|bit\s*order|msb\s*first|lsb\s*first)\b/i.test(line)) continue;
      const onlyHex =
        /^(?:(?:0x)?[0-9A-Fa-f]{1,2}(?:[\s,:]+|$))+$/.test(line) || /^[0-9A-Fa-f]{2,}$/i.test(line);
      if (onlyHex) {
        const current = ensure(i + 1);
        pushBytes(current.mosi, line, current.flags);
        if (!current.flags.includes("MOSI only")) current.flags.push("MOSI only");
        continue;
      }
      warnings.push({ line: i + 1, message: "Unparsed line" });
    }
    flush();
    return { txns, warnings };
  } catch {
    return {
      txns: [],
      warnings: [{ message: "SPI parser hit an unexpected input and stopped cleanly" }],
    };
  }
}
