import { expect, test } from "bun:test";
import { setMaskFields } from "../src/mask";
import { boundedJson, maskJson } from "../src/replay";
import { estimateFieldBytes } from "../src/sizes";

test("field weights follow real UTF8 sizes and scale long arrays", () => {
  const value = {
    title: "ş".repeat(200000),
    ok: true,
    items: Array.from({ length: 200 }, () => ({ id: 1 })),
  };
  const sizes = estimateFieldBytes(
    value,
    ["title", "ok", "items[].id"],
    500000,
  );
  expect(sizes).toEqual([400011, 10, 1400]);
  expect(
    estimateFieldBytes(value, Array(513).fill("title"), 500000),
  ).toBeUndefined();
});
test("allowlist keeps named scalars and never unmasks credentials", () => {
  try {
    setMaskFields([], ["name", "password"]);
    const v = {
      items: [{ name: "A", password: "test", price: 123 }],
      ids: [2, 4],
    };
    const expected = {
      items: [{ name: "A", password: "***", price: "***" }],
      ids: ["***", "***"],
    };
    expect(maskJson(v)).toEqual(expected);
    expect(JSON.parse(boundedJson(v, 1000).body)).toEqual(expected);
  } finally {
    setMaskFields([]);
  }
});
