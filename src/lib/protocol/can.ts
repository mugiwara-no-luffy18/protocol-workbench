import type { CanFrame, ParseWarning } from "./types";
import {
  classifyCanId,
  detectDelim,
  hexId,
  isBannerComment,
  normHeader,
  parseHexList,
  splitCsv,
  splitLines,
  stripTrailingComment,
  toAscii,
} from "./hex";

const MAX_LINES = 5000;

type Draft = {
  line: number;
  time: string;
  bus: string;
  idHexRaw: string;
  rtr: boolean;
  dlc: number | null;
  data: number[];
  flags: string[];
};

function finish(draft: Draft): CanFrame {
  const idInfo = classifyCanId(draft.idHexRaw);
  const flags = [...draft.flags, ...idInfo.flags];
  let data = draft.data;
  if (data.length > 64) {
    flags.push("over 64 bytes");
    data = data.slice(0, 64);
  }
  if (!draft.rtr && data.length > 8 && !flags.some((f) => f.includes("DLC"))) {
    flags.push("more than 8 data bytes");
  }
  const dlc = draft.dlc ?? data.length;
  if (!draft.rtr && draft.dlc !== null && data.length < draft.dlc) {
    flags.push(`truncated: DLC ${draft.dlc}, ${data.length} byte${data.length === 1 ? "" : "s"}`);
  }
  if (!draft.rtr && draft.dlc !== null && data.length > draft.dlc) {
    flags.push(`more bytes than DLC ${draft.dlc}`);
  }
  if (draft.dlc !== null && draft.dlc > 8) flags.push("DLC > 8");
  if (draft.rtr && data.length > 0) flags.push("RTR frame also had data");
  return {
    line: draft.line,
    time: draft.time || "—",
    bus: draft.bus || "—",
    id: idInfo.id,
    idHex: `0x${hexId(idInfo.id, idInfo.ide)}`,
    ide: idInfo.ide,
    rtr: draft.rtr,
    dlc,
    data: draft.rtr ? [] : data,
    ascii: draft.rtr ? "—" : toAscii(data),
    flags: unique(flags),
  };
}

function unique(flags: string[]): string[] {
  return [...new Set(flags)];
}

function fromPayload(payload: string): { rtr: boolean; dlc: number | null; data: number[]; flags: string[] } {
  if (payload === "") return { rtr: false, dlc: 0, data: [], flags: [] };
  const rtr = payload.match(/^R([0-8])?$/i);
  if (rtr) {
    return { rtr: true, dlc: rtr[1] !== undefined ? Number(rtr[1]) : 0, data: [], flags: [] };
  }
  if (/^R/i.test(payload)) {
    return { rtr: false, dlc: null, data: [], flags: ["invalid RTR field"] };
  }
  const parsed = parseHexList(payload);
  const flags: string[] = [];
  if (parsed.odd) flags.push("odd nibble, last dropped");
  if (parsed.bad.length) flags.push(`invalid data: ${parsed.bad.slice(0, 3).join(" ")}`);
  return { rtr: false, dlc: null, data: parsed.bytes, flags };
}

function matchHash(line: string): { time: string; bus: string; id: string; payload: string } | null {
  const match = line.match(
    /^(?:\(([\d.]+)\)\s+)?(?:([A-Za-z_][\w.-]*)\s+)?([0-9A-Fa-f]{1,8})#([0-9A-Fa-fR]*)\b/,
  );
  if (!match) return null;
  return {
    time: match[1] ?? "",
    bus: match[2] ?? "",
    id: match[3],
    payload: match[4] ?? "",
  };
}

function matchFd(line: string): { time: string; bus: string; id: string; dataHex: string } | null {
  const match = line.match(
    /^(?:\(([\d.]+)\)\s+)?(?:([A-Za-z_][\w.-]*)\s+)?([0-9A-Fa-f]{1,8})##([0-9A-Fa-f]+)\b/,
  );
  if (!match) return null;
  return {
    time: match[1] ?? "",
    bus: match[2] ?? "",
    id: match[3],
    dataHex: match[4].slice(1),
  };
}

function matchBracket(line: string): {
  time: string;
  bus: string;
  id: string;
  dlc: number;
  rest: string;
} | null {
  const match = line.match(
    /^(?:\(([\d.]+)\)\s+)?(?:([A-Za-z_][\w.-]*)\s+)?([0-9A-Fa-f]{1,8})\s+\[(\d{1,2})\]\s*(.*)$/,
  );
  if (!match) return null;
  return {
    time: match[1] ?? "",
    bus: match[2] ?? "",
    id: match[3],
    dlc: Number(match[4]),
    rest: match[5] ?? "",
  };
}

function draftFromHash(lineNo: number, hit: { time: string; bus: string; id: string; payload: string }): Draft {
  const payload = fromPayload(hit.payload);
  return {
    line: lineNo,
    time: hit.time,
    bus: hit.bus,
    idHexRaw: hit.id,
    rtr: payload.rtr,
    dlc: payload.dlc,
    data: payload.data,
    flags: payload.flags,
  };
}

function parseCanCsv(text: string): { frames: CanFrame[]; warnings: ParseWarning[] } | null {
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
    const hasId = headers.includes("id") || headers.includes("canid");
    const hasData = headers.includes("data") || headers.includes("dlc") || headers.includes("payload");
    if (hasId && hasData) {
      headerIndex = i;
      break;
    }
    return null;
  }
  if (headerIndex < 0) return null;
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));
  const timeI = idx(["time", "timestamp", "ts"]);
  const busI = idx(["bus", "iface", "interface", "channel"]);
  const idI = idx(["id", "canid"]);
  const dlcI = idx(["dlc", "len", "length"]);
  const dataI = idx(["data", "payload", "bytes"]);
  const rtrI = idx(["rtr", "remote"]);
  const frames: CanFrame[] = [];
  const warnings: ParseWarning[] = [];
  for (let i = headerIndex + 1; i < lines.length && i < MAX_LINES; i += 1) {
    const raw = lines[i].trim();
    if (!raw || isBannerComment(raw) !== null) continue;
    const cells = splitCsv(raw, delim);
    const idCell = (idI >= 0 ? cells[idI] : "")?.replace(/^0x/i, "") ?? "";
    if (!/^[0-9A-Fa-f]{1,8}$/.test(idCell)) {
      warnings.push({ line: i + 1, message: "CSV row skipped: ID is not hex" });
      continue;
    }
    const dataCell = dataI >= 0 ? (cells[dataI] ?? "") : "";
    const parsed = parseHexList(dataCell);
    const rtrCell = rtrI >= 0 ? (cells[rtrI] ?? "") : "";
    const rtr = /^(1|true|yes|r|rtr|remote)$/i.test(rtrCell);
    const dlcCell = dlcI >= 0 ? (cells[dlcI] ?? "") : "";
    const dlc = dlcCell !== "" && /^\d+$/.test(dlcCell) ? Number(dlcCell) : null;
    const flags: string[] = [];
    if (parsed.odd) flags.push("odd nibble, last dropped");
    if (parsed.bad.length) flags.push(`invalid data: ${parsed.bad.slice(0, 3).join(" ")}`);
    frames.push(
      finish({
        line: i + 1,
        time: timeI >= 0 ? (cells[timeI] ?? "") : "",
        bus: busI >= 0 ? (cells[busI] ?? "") : "",
        idHexRaw: idCell,
        rtr,
        dlc,
        data: parsed.bytes,
        flags,
      }),
    );
  }
  return { frames, warnings };
}

export function parseCan(text: string): { frames: CanFrame[]; warnings: ParseWarning[] } {
  try {
    const csv = parseCanCsv(text);
    if (csv) return csv;
    const lines = splitLines(text);
    const frames: CanFrame[] = [];
    const warnings: ParseWarning[] = [];
    const limit = Math.min(lines.length, MAX_LINES);
    if (lines.length > MAX_LINES) {
      warnings.push({ message: `Only the first ${MAX_LINES} lines were parsed` });
    }
    for (let i = 0; i < limit; i += 1) {
      const original = lines[i];
      const comment = isBannerComment(original);
      if (comment !== null || original.trim() === "") continue;
      const line = stripTrailingComment(original);
      const fd = matchFd(line);
      if (fd) {
        const parsed = parseHexList(fd.dataHex);
        const flags = ["CAN FD"];
        if (parsed.odd) flags.push("odd nibble, last dropped");
        if (parsed.bad.length) flags.push("invalid data");
        frames.push(
          finish({
            line: i + 1,
            time: fd.time,
            bus: fd.bus,
            idHexRaw: fd.id,
            rtr: false,
            dlc: null,
            data: parsed.bytes,
            flags,
          }),
        );
        continue;
      }
      if (line.includes("#")) {
        const hit = matchHash(line);
        if (!hit) {
          warnings.push({ line: i + 1, message: "Could not read candump ID#data" });
          continue;
        }
        frames.push(finish(draftFromHash(i + 1, hit)));
        continue;
      }
      const bracket = matchBracket(line);
      if (bracket) {
        const rest = bracket.rest.trim();
        const rtr = /remote|rtr/i.test(rest);
        const parsed = rtr ? { bytes: [], bad: [], odd: false } : parseHexList(rest);
        const flags: string[] = [];
        if (parsed.odd) flags.push("odd nibble, last dropped");
        if (parsed.bad.length) flags.push(`invalid data: ${parsed.bad.slice(0, 3).join(" ")}`);
        frames.push(
          finish({
            line: i + 1,
            time: bracket.time,
            bus: bracket.bus,
            idHexRaw: bracket.id,
            rtr,
            dlc: bracket.dlc,
            data: parsed.bytes,
            flags,
          }),
        );
        continue;
      }
      warnings.push({ line: i + 1, message: "Unparsed line" });
    }
    return { frames, warnings };
  } catch {
    return {
      frames: [],
      warnings: [{ message: "CAN parser hit an unexpected input and stopped cleanly" }],
    };
  }
}
