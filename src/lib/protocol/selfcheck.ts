import { decode } from "./decode";
import { toCsv, toJson } from "./export";
import { SAMPLES } from "./samples";
import { flipSpiBytes, readSpiMeta } from "./spi";
import { generateStub } from "./stub";

const failed: string[] = [];

function check(name: string, cond: boolean) {
  if (!cond) failed.push(name);
}

const canText = SAMPLES[0].text;
const i2cText = SAMPLES[1].text;
const spiText = SAMPLES[2].text;

const can = decode(canText, "can");
check("can count", can.can.length === 9);
check("can detect", can.detection.protocol === "can" && can.detection.confident);
check("can std", can.can[0]?.idHex === "0x123" && can.can[0]?.ide === "std" && can.can[0]?.data.length === 4);
check("can rtr", can.can.some((frame) => frame.rtr && frame.idHex === "0x2B1"));
check("can ext", can.can.filter((frame) => frame.ide === "ext").length === 2);
check(
  "can ext id",
  can.can.some((frame) => frame.idHex === "0x18FF50E5" && frame.data.length === 8),
);
check("can ascii", can.can.some((frame) => frame.ascii === "OK"));
check(
  "can bracket",
  can.can.some((frame) => frame.idHex === "0x201" && frame.dlc === 8 && frame.data.length === 8),
);
check(
  "can truncated",
  can.can.some((frame) => frame.idHex === "0x315" && frame.flags.some((flag) => flag.startsWith("truncated"))),
);
check("can time", can.can[0]?.time === "1701234567.123456" && can.can[0]?.bus === "can0");

const colon = decode("can0  400   [4]  11:22:33:44\n", "can");
check("can colon", colon.can[0]?.data.join(",") === "17,34,51,68");

const messy = decode("this is garbage\n123#ZZ\n((((\ncan0 12G [8] 11\n", "can");
check("messy no throw", Array.isArray(messy.can) && messy.warnings.length > 0);

const i2c = decode(i2cText, "i2c");
check("i2c count", i2c.i2c.length === 3);
check("i2c detect", i2c.detection.protocol === "i2c" && i2c.detection.confident);
check("i2c whoami label", i2c.i2c[0]?.label === "WHO_AM_I");
check("i2c whoami reg", i2c.i2c[0]?.register === 0x75 && i2c.i2c[0]?.readData[0] === 0x68);
check("i2c whoami addr", i2c.i2c[0]?.address === 0x68 && i2c.i2c[0]?.rw === "w+r");
check("i2c whoami ack", i2c.i2c[0]?.ack === "ACK, end NACK");
check("i2c wake", i2c.i2c[1]?.register === 0x6b && i2c.i2c[1]?.writeData[0] === 0x00 && i2c.i2c[1]?.rw === "w");
check("i2c burst", i2c.i2c[2]?.register === 0x3b && i2c.i2c[2]?.readData.length === 6);

const compact = decode("S 0x68 W ACK 0x75 ACK Sr 0x68 R ACK 0x68 NACK P\n", "i2c");
check("i2c compact", compact.i2c.length === 1 && compact.i2c[0]?.register === 0x75 && compact.i2c[0]?.readData[0] === 0x68);

const saleae = decode(
  "Time [s],Packet ID,Address,Data,Read/Write,ACK/NAK\n0.0,0,0x68,0x75,Write,ACK\n0.1,0,0x68,0x68,Read,NACK\n0.2,1,0x68,0x6B,Write,ACK\n0.3,1,0x68,0x00,Write,ACK\n",
  "i2c",
);
check("i2c csv count", saleae.i2c.length === 2);
check("i2c csv whoami", saleae.i2c[0]?.register === 0x75 && saleae.i2c[0]?.readData[0] === 0x68);
check("i2c csv write", saleae.i2c[1]?.register === 0x6b && saleae.i2c[1]?.writeData[0] === 0x00);

const spi = decode(spiText, "spi");
check("spi count", spi.spi.length === 2);
check("spi detect", spi.detection.protocol === "spi" && spi.detection.confident);
check("spi jedec", spi.spi[0]?.label === "JEDEC ID" && spi.spi[0]?.mosi[0] === 0x9f && spi.spi[0]?.miso[1] === 0xef);
check("spi read", spi.spi[1]?.mosi[0] === 0x03 && spi.spi[1]?.miso[4] === 0xa5);
check("spi no cs flag", spi.spi.every((txn) => !txn.flags.includes("no CS edge")));

const meta = readSpiMeta("MODE 3\nLSB first\nCS LOW\nMOSI 01\nMISO FF\nCS HIGH\n");
check("spi meta", meta.mode === 3 && meta.bitOrder === "lsb");
const flipped = flipSpiBytes([{ index: 1, line: 1, label: "", mosi: [0x01], miso: [0x80], flags: [] }]);
check("spi flip", flipped[0]?.mosi[0] === 0x80 && flipped[0]?.miso[0] === 0x01);

const canStub = generateStub({
  protocol: "can",
  can: can.can,
  i2c: [],
  spi: [],
  spiMode: 0,
  bitOrder: "msb",
});
check("stub can api", canStub.includes("HAL_CAN_GetRxMessage") && canStub.includes("case 0x123u"));
check("stub can ext", canStub.includes("case 0x18FF50E5u") && canStub.includes("NOT production firmware"));

const i2cStub = generateStub({
  protocol: "i2c",
  can: [],
  i2c: i2c.i2c,
  spi: [],
  spiMode: 0,
  bitOrder: "msb",
});
check("stub i2c", i2cStub.includes("HAL_I2C_Mem_Read") && i2cStub.includes("0x75u") && i2cStub.includes("HAL_I2C_Mem_Write"));

const spiStub = generateStub({
  protocol: "spi",
  can: [],
  i2c: [],
  spi: spi.spi,
  spiMode: 0,
  bitOrder: "msb",
});
check("stub spi", spiStub.includes("HAL_SPI_TransmitReceive") && spiStub.includes("0x9F") && spiStub.includes("SPI_PHASE_1EDGE"));

const csv = toCsv("can", can.can, [], []);
check("csv header", csv.startsWith("time,bus,id,ide,rtr,dlc,data,ascii,flags"));
check("json", toJson("i2c", [], i2c.i2c, [], i2c.warnings).includes('"protocol": "i2c"'));

const eight = decode("START\nADDR 0xD0 W ACK\nDATA 0x00 ACK\nSTOP\n", "i2c");
check("i2c 8bit", eight.i2c[0]?.address === 0x68 && eight.i2c[0]?.flags.some((flag) => flag.includes("8-bit")));

if (failed.length) {
  console.error(failed.join("\n"));
  process.exit(1);
}
console.log(
  "selfcheck ok",
  JSON.stringify({
    can: can.can.length,
    i2c: i2c.i2c.length,
    spi: spi.spi.length,
    warnings: can.warnings.length,
  }),
);
