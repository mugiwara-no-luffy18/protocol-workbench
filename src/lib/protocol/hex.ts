export function hexByte(n: number): string {
  return (n & 0xff).toString(16).toUpperCase().padStart(2, "0");
}

export function hexId(id: number, ide: "std" | "ext"): string {
  const width = ide === "ext" ? 8 : 3;
  return id.toString(16).toUpperCase().padStart(width, "0");
}

export function formatBytes(bytes: number[]): string {
  if (bytes.length === 0) return "—";
  return bytes.map((b) => hexByte(b)).join(" ");
}

export function toAscii(bytes: number[]): string {
  if (bytes.length === 0) return "—";
  return bytes
    .map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "."))
    .join("");
}

export function reverseByte(b: number): number {
  let x = b & 0xff;
  x = ((x & 0xf0) >> 4) | ((x & 0x0f) << 4);
  x = ((x & 0xcc) >> 2) | ((x & 0x33) << 2);
  x = ((x & 0xaa) >> 1) | ((x & 0x55) << 1);
  return x;
}

export type HexList = { bytes: number[]; bad: string[]; odd: boolean };

export function parseHexList(raw: string): HexList {
  const cleaned = raw.trim();
  if (!cleaned) return { bytes: [], bad: [], odd: false };
  const hasSep = /[\s,:|]/.test(cleaned);
  if (!hasSep) {
    const hex = cleaned.replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]+$/.test(hex)) return { bytes: [], bad: [cleaned], odd: false };
    const odd = hex.length % 2 === 1;
    const even = odd ? hex.slice(0, -1) : hex;
    const bytes: number[] = [];
    for (let i = 0; i < even.length; i += 2) {
      bytes.push(parseInt(even.slice(i, i + 2), 16));
    }
    return { bytes, bad: [], odd };
  }
  const parts = cleaned.split(/[\s,:|]+/).filter(Boolean);
  const bytes: number[] = [];
  const bad: string[] = [];
  for (const part of parts) {
    const match = part.match(/^(?:0x)?([0-9a-fA-F]{1,2})$/i);
    if (!match) bad.push(part);
    else bytes.push(parseInt(match[1], 16));
  }
  return { bytes, bad, odd: false };
}

export function splitLines(text: string): string[] {
  return text.replace(/^\uFEFF/, "").split(/\r?\n/);
}

export function stripTrailingComment(line: string): string {
  return line.replace(/\s+#.*$/, "").replace(/\s+\/\/.*$/, "").trim();
}

export function isBannerComment(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("#") && !trimmed.startsWith("//")) return null;
  return trimmed.replace(/^(?:\/\/|#)\s?/, "").trim();
}

export function splitCsv(line: string, delim: "," | ";" | "\t"): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

export function detectDelim(line: string): "," | ";" | "\t" {
  const commas = (line.match(/,/g) ?? []).length;
  const semis = (line.match(/;/g) ?? []).length;
  const tabs = (line.match(/\t/g) ?? []).length;
  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

export function normHeader(value: string): string {
  return value
    .toLowerCase()
    .replace(/\[[^\]]*]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function classifyCanId(hex: string): {
  id: number;
  ide: "std" | "ext";
  flags: string[];
} {
  const id = parseInt(hex, 16);
  const flags: string[] = [];
  if (!Number.isFinite(id)) {
    return { id: 0, ide: "std", flags: ["invalid ID"] };
  }
  if (id > 0x1fffffff) {
    flags.push("ID exceeds 29 bits");
    return { id, ide: "ext", flags };
  }
  const ide: "std" | "ext" = hex.length >= 8 || id > 0x7ff ? "ext" : "std";
  return { id, ide, flags };
}
