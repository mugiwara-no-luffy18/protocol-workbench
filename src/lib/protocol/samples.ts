import type { Protocol } from "./types";

export type Sample = {
  id: Protocol;
  title: string;
  text: string;
};

export const SAMPLES: Sample[] = [
  {
    id: "can",
    title: "CAN bus (vehicle/sensor IDs)",
    text: `# Synthetic — vehicle / sensor IDs (not a live capture)
(1701234567.123456) can0 123#DEADBEEF
(1701234567.101200) can0 1A0#0102030405060708
(1701234567.105000) can0 2B1#R
(1701234567.110400) can0 18FF50E5#1122334455667788
(1701234567.120800) can0 0CF00400#F07D7D000000F87D
(1701234567.150000) can0 5A1#4F4B
can0  201   [8]  11 22 33 44 55 66 77 88
can0  315   [8]  AA BB
can0  400   [4]  11 22 33 44
`,
  },
  {
    id: "i2c",
    title: "I2C register read/write",
    text: `# Synthetic I2C — IMU whoami, config write, burst read (not a live capture)

# WHO_AM_I
START
ADDR 0x68 W ACK
DATA 0x75 ACK
RESTART
ADDR 0x68 R ACK
DATA 0x68 NACK
STOP

# Wake
START
ADDR 0x68 W ACK
DATA 0x6B ACK
DATA 0x00 ACK
STOP

# Accel burst
START
ADDR 0x68 W ACK
DATA 0x3B ACK
RESTART
ADDR 0x68 R ACK
DATA 0x01 ACK
DATA 0xF0 ACK
DATA 0x00 ACK
DATA 0x40 ACK
DATA 0xFF ACK
DATA 0x10 NACK
STOP
`,
  },
  {
    id: "spi",
    title: "SPI flash/sensor transaction",
    text: `# Synthetic SPI — flash JEDEC ID and a sensor read (not a live capture)

# JEDEC ID
CS LOW
MOSI 9F 00 00 00
MISO 00 EF 40 16
CS HIGH

# Read 0x03
CS LOW
MOSI 03 00 10 00 00 00 00 00
MISO 00 00 00 00 A5 5A C3 3C
CS HIGH
`,
  },
];
