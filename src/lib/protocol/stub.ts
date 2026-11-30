import { hexByte } from "./hex";
import type { BitOrder, CanFrame, I2cTxn, Protocol, SpiMode, SpiTxn } from "./types";

const BANNER = `/**
 * Protocol Workbench — STM32 HAL starting stub.
 * NOT production firmware. Check filters, length, endianness, timeouts,
 * and every HAL status before this is flashed.
 */`;

function ident(label: string, fallback: string): string {
  const cleaned = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^([0-9])/, "n_$1");
  return (cleaned || fallback).slice(0, 40);
}

function cBytes(bytes: number[]): string {
  return bytes.map((b) => `0x${hexByte(b)}`).join(", ");
}

function modeFields(mode: SpiMode, bitOrder: BitOrder): { cpol: string; cpha: string; first: string; note: string } {
  const cpol = mode >= 2 ? "SPI_POLARITY_HIGH" : "SPI_POLARITY_LOW";
  const cpha = mode % 2 === 1 ? "SPI_PHASE_2EDGE" : "SPI_PHASE_1EDGE";
  const first = bitOrder === "lsb" ? "SPI_FIRSTBIT_LSB" : "SPI_FIRSTBIT_MSB";
  return {
    cpol,
    cpha,
    first,
    note: `Mode ${mode} (CPOL ${mode >= 2 ? 1 : 0}, CPHA ${mode % 2}), ${bitOrder.toUpperCase()} first`,
  };
}

function canStub(frames: CanFrame[]): string {
  type Group = {
    ide: "std" | "ext";
    id: number;
    idHex: string;
    len: number;
    rtrOnly: boolean;
    truncated: boolean;
  };
  const groups: Group[] = [];
  const index = new Map<string, Group>();
  for (const frame of frames) {
    if (frame.flags.some((flag) => flag.includes("exceeds") || flag.includes("invalid ID"))) continue;
    const key = `${frame.ide}:${frame.id}`;
    let group = index.get(key);
    if (!group) {
      group = {
        ide: frame.ide,
        id: frame.id,
        idHex: frame.idHex,
        len: frame.rtr ? 0 : frame.data.length,
        rtrOnly: frame.rtr,
        truncated: frame.flags.some((flag) => flag.startsWith("truncated")),
      };
      index.set(key, group);
      groups.push(group);
    } else if (!frame.rtr) {
      group.rtrOnly = false;
      if (group.len === 0) group.len = frame.data.length;
      if (frame.flags.some((flag) => flag.startsWith("truncated"))) group.truncated = true;
    }
  }
  const shown = groups.slice(0, 32);
  const omitted = groups.length - shown.length;
  const std = shown.filter((g) => g.ide === "std");
  const ext = shown.filter((g) => g.ide === "ext");

  const arm = (group: Group, idField: "StdId" | "ExtId") => {
    const hex = `${group.idHex}u`;
    if (group.rtrOnly) {
      return `    case ${hex}: /* remote request, no payload */\n      break;`;
    }
    const note = group.truncated ? "\n      /* Capture was truncated — do not trust a short DLC. */" : "";
    const len = Math.min(Math.max(group.len, 0), 8);
    return `    case ${hex}: {${note}
      if (hdr.RTR == CAN_RTR_REMOTE) break;
      if (hdr.DLC < ${len}u) return;
      uint8_t payload[${Math.max(len, 1)}];
      memcpy(payload, data, ${len}u);
      can_use(hdr.${idField}, payload, ${len}u);
      break;
    }`;
  };

  const stdSwitch =
    std.length === 0
      ? "    /* no standard IDs in this capture */"
      : std.map((g) => arm(g, "StdId")).join("\n");
  const extSwitch =
    ext.length === 0
      ? "    /* no extended IDs in this capture */"
      : ext.map((g) => arm(g, "ExtId")).join("\n");

  return `${BANNER}
#include "main.h"
#include <string.h>

/* bxCAN (STM32F1/F4 class). G4/H7 parts should use HAL_FDCAN_GetRxMessage. */

#define BRINGUP_CAN_MAX 8u

static void can_use(uint32_t id, const uint8_t *data, uint8_t len) {
  /* Replace with signal unpacking. */
  (void)id;
  (void)data;
  (void)len;
}

void HAL_CAN_RxFifo0MsgPendingCallback(CAN_HandleTypeDef *hcan) {
  CAN_RxHeaderTypeDef hdr;
  uint8_t data[BRINGUP_CAN_MAX];

  if (HAL_CAN_GetRxMessage(hcan, CAN_RX_FIFO0, &hdr, data) != HAL_OK) {
    return;
  }

  if (hdr.IDE == CAN_ID_EXT) {
    switch (hdr.ExtId) {
${extSwitch}
    default:
      break;
    }
    return;
  }

  switch (hdr.StdId) {
${stdSwitch}
  default:
    break;
  }
}
${omitted > 0 ? `\n/* ${omitted} additional IDs omitted from this stub. */\n` : ""}`;
}

function i2cStub(txns: I2cTxn[]): string {
  const shown = txns.slice(0, 16);
  const blocks = shown.map((txn, i) => {
    const name = ident(txn.label, `txn_${i + 1}`);
    const addr = txn.address === null ? null : `${txn.address.toString(16).toUpperCase()}u`;
    if (addr === null) {
      return `  /* txn ${i + 1}: no 7-bit address decoded — not emitted */`;
    }
    const dev = `(0x${addr} << 1)`;
    const lines: string[] = [];
    lines.push(
      `  /* txn ${i + 1}${txn.label ? ` ${txn.label}` : ""}: 7-bit 0x${addr.replace(/u$/, "")} ${txn.rw} */`,
    );
    if (txn.register !== null && txn.readData.length > 0 && txn.writeData.length === 0) {
      lines.push(`  uint8_t ${name}[${txn.readData.length}] = {0};`);
      lines.push(
        `  st = HAL_I2C_Mem_Read(hi2c, ${dev}, 0x${hexByte(txn.register)}u, I2C_MEMADD_SIZE_8BIT, ${name}, ${txn.readData.length}u, BRINGUP_I2C_TIMEOUT_MS);`,
      );
    } else if (txn.register !== null && txn.writeData.length > 0 && txn.readData.length === 0) {
      lines.push(`  const uint8_t ${name}[] = { ${cBytes(txn.writeData)} };`);
      lines.push(
        `  st = HAL_I2C_Mem_Write(hi2c, ${dev}, 0x${hexByte(txn.register)}u, I2C_MEMADD_SIZE_8BIT, (uint8_t *)${name}, sizeof ${name}, BRINGUP_I2C_TIMEOUT_MS);`,
      );
    } else if (txn.register !== null && txn.writeData.length > 0 && txn.readData.length > 0) {
      lines.push(`  const uint8_t ${name}_tx[] = { ${cBytes(txn.writeData)} };`);
      lines.push(`  uint8_t ${name}_rx[${txn.readData.length}] = {0};`);
      lines.push(
        `  st = HAL_I2C_Mem_Write(hi2c, ${dev}, 0x${hexByte(txn.register)}u, I2C_MEMADD_SIZE_8BIT, (uint8_t *)${name}_tx, sizeof ${name}_tx, BRINGUP_I2C_TIMEOUT_MS);`,
      );
      lines.push(
        `  st = HAL_I2C_Mem_Read(hi2c, ${dev}, 0x${hexByte(txn.register)}u, I2C_MEMADD_SIZE_8BIT, ${name}_rx, ${txn.readData.length}u, BRINGUP_I2C_TIMEOUT_MS);`,
      );
    } else if (txn.writeData.length > 0 || (txn.register === null && txn.rw !== "r")) {
      const bytes = txn.register !== null ? [txn.register, ...txn.writeData] : txn.writeData;
      if (bytes.length === 0) {
        lines.push("  /* empty write skipped */");
      } else {
        lines.push(`  const uint8_t ${name}_tx[] = { ${cBytes(bytes)} };`);
        lines.push(
          `  st = HAL_I2C_Master_Transmit(hi2c, ${dev}, (uint8_t *)${name}_tx, sizeof ${name}_tx, BRINGUP_I2C_TIMEOUT_MS);`,
        );
      }
    }
    if (txn.register === null && txn.readData.length > 0) {
      lines.push(`  uint8_t ${name}_rx[${txn.readData.length}] = {0};`);
      lines.push(
        `  st = HAL_I2C_Master_Receive(hi2c, ${dev}, ${name}_rx, ${txn.readData.length}u, BRINGUP_I2C_TIMEOUT_MS);`,
      );
    }
    lines.push("  if (st != HAL_OK) {");
    lines.push("    (void)HAL_I2C_GetError(hi2c);");
    lines.push("  }");
    return lines.join("\n");
  });

  return `${BANNER}
#include "main.h"

/* 7-bit addresses are shifted left for the HAL DevAddress argument.
 * Register pointer is the first write byte of each decoded transaction.
 */

#define BRINGUP_I2C_TIMEOUT_MS 100u

void bringup_i2c(I2C_HandleTypeDef *hi2c) {
  HAL_StatusTypeDef st = HAL_OK;
  (void)st;

${blocks.join("\n\n")}
}
${txns.length > shown.length ? `\n/* ${txns.length - shown.length} later transactions omitted. */\n` : ""}`;
}

function spiStub(txns: SpiTxn[], mode: SpiMode, bitOrder: BitOrder): string {
  const fields = modeFields(mode, bitOrder);
  const shown = txns.slice(0, 16);
  const blocks = shown.map((txn, i) => {
    const name = ident(txn.label, `xfer_${i + 1}`);
    const mosi = txn.mosi;
    const miso = txn.miso;
    const lines: string[] = [];
    lines.push(`  /* txn ${i + 1}${txn.label ? ` ${txn.label}` : ""} */`);
    if (mosi.length === 0 && miso.length === 0) {
      lines.push("  /* empty transfer skipped */");
      return lines.join("\n");
    }
    if (miso.length === 0) {
      lines.push(`  const uint8_t ${name}_tx[] = { ${cBytes(mosi)} };`);
      lines.push("  HAL_GPIO_WritePin(SPI_CS_GPIO_Port, SPI_CS_Pin, GPIO_PIN_RESET);");
      lines.push(
        `  st = HAL_SPI_Transmit(hspi, (uint8_t *)${name}_tx, sizeof ${name}_tx, BRINGUP_SPI_TIMEOUT_MS);`,
      );
      lines.push("  HAL_GPIO_WritePin(SPI_CS_GPIO_Port, SPI_CS_Pin, GPIO_PIN_SET);");
    } else if (mosi.length === 0) {
      lines.push(`  uint8_t ${name}_rx[${miso.length}] = {0};`);
      lines.push("  HAL_GPIO_WritePin(SPI_CS_GPIO_Port, SPI_CS_Pin, GPIO_PIN_RESET);");
      lines.push(
        `  st = HAL_SPI_Receive(hspi, ${name}_rx, ${miso.length}u, BRINGUP_SPI_TIMEOUT_MS);`,
      );
      lines.push("  HAL_GPIO_WritePin(SPI_CS_GPIO_Port, SPI_CS_Pin, GPIO_PIN_SET);");
    } else {
      const n = Math.max(mosi.length, miso.length);
      const tx = mosi.concat(Array.from({ length: n - mosi.length }, () => 0xff));
      const note =
        mosi.length === miso.length
          ? ""
          : "  /* Lengths differed; MOSI padded with 0xFF dummy clocks. */\n";
      lines.push(note.trimEnd());
      lines.push(`  const uint8_t ${name}_tx[] = { ${cBytes(tx)} };`);
      lines.push(`  uint8_t ${name}_rx[${n}] = {0};`);
      lines.push("  HAL_GPIO_WritePin(SPI_CS_GPIO_Port, SPI_CS_Pin, GPIO_PIN_RESET);");
      lines.push(
        `  st = HAL_SPI_TransmitReceive(hspi, (uint8_t *)${name}_tx, ${name}_rx, sizeof ${name}_tx, BRINGUP_SPI_TIMEOUT_MS);`,
      );
      lines.push("  HAL_GPIO_WritePin(SPI_CS_GPIO_Port, SPI_CS_Pin, GPIO_PIN_SET);");
    }
    lines.push("  if (st != HAL_OK) {");
    lines.push("    (void)HAL_SPI_GetError(hspi);");
    lines.push("  }");
    return lines.filter((line) => line !== "").join("\n");
  });

  return `${BANNER}
#include "main.h"

/* ${fields.note}.
 * hspi->Init.CLKPolarity = ${fields.cpol};
 * hspi->Init.CLKPhase    = ${fields.cpha};
 * hspi->Init.FirstBit    = ${fields.first};
 * Re-run HAL_SPI_Init after editing those fields.
 * Define SPI_CS_GPIO_Port and SPI_CS_Pin (active-low chip select).
 */

#define BRINGUP_SPI_TIMEOUT_MS 100u

void bringup_spi(SPI_HandleTypeDef *hspi) {
  HAL_StatusTypeDef st = HAL_OK;
  (void)st;

${blocks.join("\n\n")}
}
${txns.length > shown.length ? `\n/* ${txns.length - shown.length} later transactions omitted. */\n` : ""}`;
}

export function generateStub(input: {
  protocol: Protocol;
  can: CanFrame[];
  i2c: I2cTxn[];
  spi: SpiTxn[];
  spiMode: SpiMode;
  bitOrder: BitOrder;
}): string {
  if (input.protocol === "can") {
    if (input.can.length === 0) return `${BANNER}\n/* No CAN frames decoded. */\n`;
    return canStub(input.can);
  }
  if (input.protocol === "i2c") {
    if (input.i2c.length === 0) return `${BANNER}\n/* No I2C transactions decoded. */\n`;
    return i2cStub(input.i2c);
  }
  if (input.spi.length === 0) return `${BANNER}\n/* No SPI transactions decoded. */\n`;
  return spiStub(input.spi, input.spiMode, input.bitOrder);
}
