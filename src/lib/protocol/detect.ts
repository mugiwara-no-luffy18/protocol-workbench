import type { Detection, Protocol } from "./types";
import { splitLines } from "./hex";

export function detectProtocol(text: string): Detection {
  let can = 0;
  let i2c = 0;
  let spi = 0;
  const lines = splitLines(text).slice(0, 2000);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    if (/[0-9A-Fa-f]{1,8}#(?:[0-9A-Fa-f]|R)/.test(line)) can += 3;
    if (/\[[0-9]{1,2}\]/.test(line) && /[0-9A-Fa-f]{2,8}/.test(line)) can += 2;
    if (/\b(?:v?can|slcan)\d*\b/i.test(line)) can += 2;
    if (/^(?:start|stop|restart|repeated\s+start|s|p|sr)$/i.test(line)) i2c += 2;
    if (
      /\b(?:ack|nack|nak)\b/i.test(line) &&
      /\b(?:addr|address|data|0x[0-9a-f]+)\b/i.test(line)
    ) {
      i2c += 3;
    }
    if (/\bi2c\b/i.test(line)) i2c += 1;
    if (/\b(?:mosi|miso)\b/i.test(line)) spi += 3;
    if (/^cs\s*(?:low|high|fall|rise|assert|deassert|active|idle)/i.test(line)) spi += 3;
    if (/\bspi\b/i.test(line)) spi += 1;
  }
  const ranked: { protocol: Protocol; score: number }[] = [
    { protocol: "can", score: can },
    { protocol: "i2c", score: i2c },
    { protocol: "spi", score: spi },
  ];
  ranked.sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const next = ranked[1];
  if (!best || best.score < 3) return { protocol: null, confident: false };
  return {
    protocol: best.protocol,
    confident: best.score >= next.score + 2,
  };
}
