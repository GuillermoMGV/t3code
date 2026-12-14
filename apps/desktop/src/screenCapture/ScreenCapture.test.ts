// oxlint-disable t3code/no-mock-soup-in-tests -- Electron cannot load under vitest; the capture logic under test is pure.
import { assert, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { pickDisplaySource, screenCaptureFileName } from "./ScreenCapture.ts";

const sources = [
  { display_id: "11", name: "Screen 1" },
  { display_id: "22", name: "Screen 2" },
];

it("picks the source of the clicked display", () => {
  assert.strictEqual(pickDisplaySource(sources, 22, 0)?.name, "Screen 2");
});

it("falls back to enumeration order when display ids are missing", () => {
  const unnamed = [
    { display_id: "", name: "Screen 1" },
    { display_id: "", name: "Screen 2" },
  ];
  assert.strictEqual(pickDisplaySource(unnamed, 22, 1)?.name, "Screen 2");
  assert.strictEqual(pickDisplaySource([unnamed[0]!], 22, 1)?.name, "Screen 1");
});

it("names captures with a filesystem-safe timestamp", () => {
  assert.strictEqual(
    screenCaptureFileName("2026-12-12T10:30:05.123Z"),
    "screenshot-2026-12-12T10-30-05.png",
  );
});
