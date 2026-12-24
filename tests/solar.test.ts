// The sun's gestures and idle shows. Intent, from the approved plan for the solar system: "Gestures
// and idle shows stay as built", which includes that none of them leaves the sun changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { frameOf, GESTURES, REST, SHOWS } from "../src/ui/solar/shows.js";

test("every gesture and show starts and ends with the sun at rest, so nothing jumps", () => {
  const moved: string[] = [];
  // Where the eyes look, a sketch's drawn share and two turns by whole notches may differ at the ends.
  const free = ["draw", "lookX", "lookY", "collarTurn", "pairTurn", "look"];
  for (const [name, clip] of Object.entries({ ...GESTURES, ...SHOWS })) {
    for (const t of [0, 1]) {
      const frame = frameOf(clip, t);
      for (const [part, rest] of Object.entries(REST)) {
        // A whole turn of the head ends where it began.
        const off = part === "roll" ? Math.sin(frame[part]! / 2) : frame[part]! - rest;
        if (!free.includes(part) && !(Math.abs(off) < 0.02)) moved.push(`${name}.${part} is ${frame[part]} at ${t}`);
      }
    }
  }
  assert.deepEqual(moved, []);
});
