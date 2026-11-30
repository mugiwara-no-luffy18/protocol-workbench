import { parseCan } from "./can";
import { detectProtocol } from "./detect";
import { parseI2c } from "./i2c";
import { parseSpi, readSpiMeta } from "./spi";
import type { DecodeModel, Protocol } from "./types";

export function decode(text: string, protocol: Protocol): DecodeModel {
  const detection = detectProtocol(text);
  const spiMeta = readSpiMeta(text);
  const empty: DecodeModel = {
    detection,
    warnings: [],
    can: [],
    i2c: [],
    spi: [],
    spiMeta,
  };
  if (protocol === "can") {
    const parsed = parseCan(text);
    return { ...empty, warnings: parsed.warnings, can: parsed.frames };
  }
  if (protocol === "i2c") {
    const parsed = parseI2c(text);
    return { ...empty, warnings: parsed.warnings, i2c: parsed.txns };
  }
  const parsed = parseSpi(text);
  return { ...empty, warnings: parsed.warnings, spi: parsed.txns };
}
