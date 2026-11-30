# Protocol Workbench

[![Live demo](https://img.shields.io/badge/live_demo-GitHub_Pages-3ddc97?style=flat-square)](https://mugiwara-no-luffy18.github.io/protocol-workbench/)
[![Client-side](https://img.shields.io/badge/client--side-100%25-7ec8f0?style=flat-square)](https://mugiwara-no-luffy18.github.io/protocol-workbench/)

A browser-based bench tool for CAN, I2C, and SPI captures. Paste a dump or upload a log, see each frame or transaction decoded into a table with warnings for anything malformed, then export CSV or JSON or draft an STM32 HAL C stub to start from, all without a backend.

**[Open the live demo →](https://mugiwara-no-luffy18.github.io/protocol-workbench/)**

The demo opens on a synthetic vehicle CAN log. Frame `0x315` claims DLC 8 but carries only 2 bytes, so it is flagged as truncated and the status pill reads **WARN · 9**.

<p align="center">
  <img src="screenshots/can.png" alt="Protocol Workbench decoding the synthetic CAN log with frame 0x315 flagged as truncated" width="900" />
</p>

## Features

- **CAN** — candump-style lines (`123#DEADBEEF`, `id [dlc] bytes`) with standard 11-bit and extended 29-bit IDs, RTR, DLC, data bytes, and ASCII. Frames whose payload does not match the DLC are flagged.
- **I2C** — START/ADDR/DATA/STOP or compact `S … P` traces grouped into register reads and writes, with 7-bit address, register, write/read data, and ACK/NACK.
- **SPI** — CS-framed MOSI/MISO transactions. Mode 0–3 and MSB/LSB first are editable; LSB reverses bits in each byte only when it disagrees with the dump.
- **Ingest** — paste text or upload `.txt`, `.log`, or `.csv`. Auto-detect switches protocol when the format is obvious; clicking a protocol tab locks an override. Bad lines become warnings instead of crashing the decoder.
- **STM32 HAL C stub** — drafts a bxCAN RX switch, `HAL_I2C_Mem_Read`/`HAL_I2C_Mem_Write`, or `HAL_SPI_TransmitReceive` from the decoded capture. It is marked as a starting stub, not production firmware.
- **Export** — copy or download CSV and JSON of the decoded table, and copy or download the `.c` stub.
- **Built-in synthetic samples** — CAN bus (vehicle/sensor IDs), I2C register read/write (WHO_AM_I, config write, burst read), and SPI flash/sensor transaction.

<p align="center">
  <img src="screenshots/i2c.png" alt="I2C register groups with the generated STM32 HAL starting stub" width="900" />
</p>

## Tech stack

- TypeScript, React 19, Vite 8
- Tailwind CSS 4, lucide-react, IBM Plex Sans/Mono via Fontsource
- 100% client-side — no API keys, no database, no file uploads to a server

## Run locally

```bash
git clone https://github.com/mugiwara-no-luffy18/protocol-workbench.git
cd protocol-workbench
npm install
npm run dev
```

The dev server starts at [http://localhost:8080](http://localhost:8080).

```bash
npm run build       # production build for GitHub Pages (base: /protocol-workbench/)
npm run typecheck
npx tsx src/lib/protocol/selfcheck.ts   # decoder self-check against the built-in samples
```

## Deploy

Pushes to `main` build and publish the static SPA to GitHub Pages via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). After the first run, the app is at:

https://mugiwara-no-luffy18.github.io/protocol-workbench/

## License

This project is published for portfolio and engineering demonstration use. Built by [Guru Saran T M](https://github.com/mugiwara-no-luffy18).
