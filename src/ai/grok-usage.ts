// Grok's weekly use, from the meter behind grok.com's usage page. xAI documents neither the address nor
// the message, so anything this does not recognise gives no number.
// Adapted from Infinitary's reader, Copyright (c) 2026 Infinitary Labs, Inc. (MIT, see NOTICE).
import type { Left } from "./types.ts";

export const GROK_USAGE_URL = "https://grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig";
const WEEKLY = 2n;

type Field = { number: number; wire: number; varint?: bigint; bytes?: Uint8Array };

function fields(data: Uint8Array): Field[] {
  const found: Field[] = [];
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      const byte = data[at++];
      if (byte === undefined || shift > 63n) throw new Error("Broken message.");
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
  };
  const take = (length: number) => {
    if (length < 0 || at + length > data.length) throw new Error("Broken message.");
    return data.subarray(at, (at += length));
  };
  while (at < data.length) {
    const tag = varint();
    const number = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) found.push({ number, wire, varint: varint() });
    else if (wire === 1) found.push({ number, wire, bytes: take(8) });
    else if (wire === 2) found.push({ number, wire, bytes: take(Number(varint())) });
    else if (wire === 5) found.push({ number, wire, bytes: take(4) });
    else throw new Error("Broken message.");
  }
  return found;
}

const inside = (all: Field[], number: number) => {
  const bytes = all.find((field) => field.number === number && field.wire === 2)?.bytes;
  return bytes && fields(bytes);
};
const whole = (all: Field[], number: number) => all.find((field) => field.number === number && field.wire === 0)?.varint;

/** The data of a gRPC-web answer: frames of one flag byte, a length and that many bytes. */
function message(body: Uint8Array): Uint8Array | null {
  let data: Uint8Array | null = null;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let at = 0; at + 5 <= body.length;) {
    const length = view.getUint32(at + 1);
    if (at + 5 + length > body.length) return null;
    const content = body.subarray(at + 5, at + 5 + length);
    if (body[at]! & 0x80) {
      const status = /grpc-status:\s*(\d+)/i.exec(new TextDecoder().decode(content))?.[1];
      if (status && status !== "0") return null;
    } else data = content;
    at += 5 + length;
  }
  return data;
}

export function grokWeek(body: Uint8Array): Left {
  try {
    const data = message(body);
    const config = data && inside(fields(data), 1);
    const period = config && inside(config, 8);
    if (!period || whole(period, 1) !== WEEKLY) return null;
    const time = (number: number) => {
      const stamp = inside(period, number);
      const seconds = stamp && whole(stamp, 1);
      return seconds === undefined ? undefined : Number(seconds) * 1000;
    };
    const start = time(2);
    const end = time(3);
    if (start === undefined || end === undefined || end <= start) return null;
    const percent = config.find((field) => field.number === 1 && field.wire === 5)?.bytes;
    // The message leaves a zero out, so a whole period without a percentage is a week with nothing used.
    const used = percent ? new DataView(percent.buffer, percent.byteOffset, 4).getFloat32(0, true) : 0;
    if (!Number.isFinite(used)) return null;
    return [{ name: "week", usedPercent: Math.round(Math.min(100, Math.max(0, used))), resetsAt: new Date(end).toISOString() }];
  } catch {
    return null;
  }
}
