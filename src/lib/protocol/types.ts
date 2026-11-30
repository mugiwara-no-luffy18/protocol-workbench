export type Protocol = "can" | "i2c" | "spi";

export type SpiMode = 0 | 1 | 2 | 3;

export type BitOrder = "msb" | "lsb";

export type ParseWarning = {
  line?: number;
  message: string;
};

export type CanFrame = {
  line: number;
  time: string;
  bus: string;
  id: number;
  idHex: string;
  ide: "std" | "ext";
  rtr: boolean;
  dlc: number;
  data: number[];
  ascii: string;
  flags: string[];
};

export type I2cTxn = {
  index: number;
  line: number;
  label: string;
  address: number | null;
  addressText: string;
  rw: "r" | "w" | "w+r" | "unknown";
  register: number | null;
  writeData: number[];
  readData: number[];
  ack: string;
  flags: string[];
};

export type SpiTxn = {
  index: number;
  line: number;
  label: string;
  mosi: number[];
  miso: number[];
  flags: string[];
};

export type SpiMeta = {
  mode: SpiMode | null;
  bitOrder: BitOrder | null;
};

export type Detection = {
  protocol: Protocol | null;
  confident: boolean;
};

export type DecodeModel = {
  detection: Detection;
  warnings: ParseWarning[];
  can: CanFrame[];
  i2c: I2cTxn[];
  spi: SpiTxn[];
  spiMeta: SpiMeta;
};
