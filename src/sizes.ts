import { joinPath } from "./core/shape";
import { diagnostics } from "./diagnostics";
/** Bounded sample. Each named leaf includes its JSON key and separator.
 * Scale array samples to array length. Never serialize an entire object. */
export function estimateFieldBytes(
  value: unknown,
  paths: string[],
  bytes: number,
) {
  if (!paths.length || paths.length > 512 || bytes <= 0) return;
  const start = performance.now();
  try {
    const totals = new Map<string, number>();
    let visits = 0,
      characters = 0;
    const encoder = new TextEncoder();
    function length(v: unknown) {
      if (typeof v === "string") {
        characters += Math.min(v.length, 4096);
        if (characters > 65536) throw new RangeError();
        if (v.length > 4096)
          return (
            2 +
            ((encoder.encode(JSON.stringify(v.slice(0, 4096))).length - 2) *
              v.length) /
              4096
          );
      }
      return encoder.encode(JSON.stringify(v)).length;
    }
    function walk(
      v: unknown,
      path: string,
      scale: number,
      overhead: number,
      depth: number,
    ) {
      if (++visits > 2048 || depth > 9) throw new RangeError();
      if (Array.isArray(v)) {
        const n = Math.min(20, v.length);
        for (let i = 0; i < n; i++)
          walk(v[i], `${path}[]`, (scale * v.length) / n, 1, depth + 1);
        return;
      }
      if (v && typeof v === "object") {
        for (const key of Object.keys(v))
          walk(
            (v as Record<string, unknown>)[key],
            joinPath(path, key),
            scale,
            length(key) + 2,
            depth + 1,
          );
        return;
      }
      totals.set(
        path,
        (totals.get(path) ?? 0) + scale * (length(v) + overhead),
      );
    }
    walk(value, "", 1, 0, 0);
    const raw = paths.map((p) => totals.get(p) ?? 0);
    const total = raw.reduce((a, b) => a + b, 0);
    if (!total) return;
    const factor = Math.min(1, bytes / total);
    diagnostics.sized++;
    return raw.map((n) => Math.floor(n * factor));
  } catch {
    return undefined;
  } finally {
    diagnostics.sizingMs += performance.now() - start;
  }
}
