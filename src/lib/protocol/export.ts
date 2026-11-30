import { formatBytes, hexByte } from "./hex";
import type { CanFrame, I2cTxn, ParseWarning, Protocol, SpiTxn } from "./types";

function cell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function table(headers: string[], rows: string[][]): string {
  return [headers.join(","), ...rows.map((row) => row.map(cell).join(","))].join("\n");
}

function flags(list: string[]): string {
  return list.join("; ");
}

export function canCsv(frames: CanFrame[]): string {
  return table(
    ["time", "bus", "id", "ide", "rtr", "dlc", "data", "ascii", "flags"],
    frames.map((frame) => [
      frame.time,
      frame.bus,
      frame.idHex,
      frame.ide,
      frame.rtr ? "yes" : "no",
      String(frame.dlc),
      formatBytes(frame.data),
      frame.ascii,
      flags(frame.flags),
    ]),
  );
}

export function i2cCsv(txns: I2cTxn[]): string {
  return table(
    ["index", "line", "label", "address", "direction", "register", "write", "read", "ack", "flags"],
    txns.map((txn) => [
      String(txn.index),
      String(txn.line),
      txn.label,
      txn.addressText,
      txn.rw,
      txn.register === null ? "" : `0x${hexByte(txn.register)}`,
      formatBytes(txn.writeData),
      formatBytes(txn.readData),
      txn.ack,
      flags(txn.flags),
    ]),
  );
}

export function spiCsv(txns: SpiTxn[]): string {
  return table(
    ["index", "line", "label", "mosi", "miso", "flags"],
    txns.map((txn) => [
      String(txn.index),
      String(txn.line),
      txn.label,
      formatBytes(txn.mosi),
      formatBytes(txn.miso),
      flags(txn.flags),
    ]),
  );
}

export function toCsv(protocol: Protocol, can: CanFrame[], i2c: I2cTxn[], spi: SpiTxn[]): string {
  if (protocol === "can") return canCsv(can);
  if (protocol === "i2c") return i2cCsv(i2c);
  return spiCsv(spi);
}

export function toJson(
  protocol: Protocol,
  can: CanFrame[],
  i2c: I2cTxn[],
  spi: SpiTxn[],
  warnings: ParseWarning[],
): string {
  const frames = protocol === "can" ? can : protocol === "i2c" ? i2c : spi;
  return JSON.stringify(
    {
      tool: "Protocol Workbench",
      protocol,
      warningCount: warnings.length,
      warnings,
      count: frames.length,
      frames,
    },
    null,
    2,
  );
}
