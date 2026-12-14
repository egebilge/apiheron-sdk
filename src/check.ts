// The CI change check: asks Apiheron whether a release (or a planned set of
// response fields) would drop a field the frontend was observed reading.
// Node 18+ and Bun; no dependencies. Run it as `npx -p @apiheron/sdk apiheron-check`.
import { appendFile, readFile, writeFile } from "node:fs/promises";

export type CheckResult = {
  ok: boolean;
  violations: { method: string; route: string; path: string }[];
  uncheckedEndpoints: string[];
  missingScenarios?: string[];
  pendingRemovals?: {
    method: string;
    route: string;
    path: string;
    status: string;
    judgedDays: number;
  }[];
};

export const USAGE =
  "Usage: apiheron-check --baseline RELEASE (--current RELEASE | --manifest FILE) [--since EPOCH_MS] [--scenario NAME] [--summary FILE]";

const FLAGS = [
  "--baseline",
  "--current",
  "--manifest",
  "--since",
  "--scenario",
  "--summary",
] as const;
type Flag = (typeof FLAGS)[number];

/** Exit 0: observed check clear; 1: removed read fields; 2: incomplete/invalid/unavailable evidence. */
export function checkExitCode(result: unknown): 0 | 1 | 2 {
  if (!result || typeof result !== "object") return 2;
  const value = result as Record<string, unknown>;
  if (
    !Array.isArray(value.violations) ||
    !Array.isArray(value.uncheckedEndpoints)
  )
    return 2;
  if (value.violations.length) return 1;
  if (
    [value.missingScenarios, value.pendingRemovals].some(
      (v) => v !== undefined && (!Array.isArray(v) || v.length > 0),
    )
  )
    return 2;
  return value.ok === true && !value.uncheckedEndpoints.length ? 0 : 2;
}

export function parseArgs(argv: string[]) {
  const args = new Map<Flag, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i] as Flag;
    const value = argv[i + 1];
    if (
      !FLAGS.includes(key) ||
      !value ||
      value.startsWith("--") ||
      args.has(key)
    )
      throw new Error(USAGE);
    args.set(key, value);
  }
  if (!args.get("--baseline")) throw new Error(USAGE);
  if (Boolean(args.get("--current")) === Boolean(args.get("--manifest")))
    throw new Error("Provide exactly one of --current or --manifest.");
  const since = args.get("--since");
  if (since !== undefined && !/^\d+$/.test(since))
    throw new Error("--since takes epoch milliseconds.");
  return args;
}

/** Text from the observed app, shown as code: no Markdown, links or @mentions. */
const code = (text: string) =>
  `\`${text.replace(/[`\r\n]/g, " ").replace(/\|/g, "\\|")}\``;

const LISTED = 50;
export const SUMMARY_MARKER = "<!-- apiheron-check -->";

/** Markdown for a pull request comment or a job summary. */
export function checkSummary(
  result: unknown,
  compared: {
    baseline: string;
    current?: string;
    manifest?: string;
    scenario?: string;
    since?: string;
  },
) {
  const exit = checkExitCode(result);
  const value = (result ?? {}) as Partial<CheckResult>;
  const violations = Array.isArray(value.violations) ? value.violations : [];
  const unchecked = Array.isArray(value.uncheckedEndpoints)
    ? value.uncheckedEndpoints
    : [];
  const title = [
    "Passed: no field the frontend was observed reading would disappear.",
    "Failed: fields the frontend was observed reading would disappear.",
    "Not enough evidence: some endpoints could not be checked.",
  ][exit];
  const lines = [
    SUMMARY_MARKER,
    `### Apiheron change check`,
    "",
    `**${title}**`,
    "",
    compared.manifest
      ? `Baseline ${code(compared.baseline)} against the planned fields in ${code(compared.manifest)}.`
      : `Baseline ${code(compared.baseline)} against ${code(compared.current ?? "")}.`,
  ];
  if (compared.scenario)
    lines.push(
      "",
      `Coverage scenario · ${code(compared.scenario)}. Baseline reads include other observed scenarios.`,
    );
  if (compared.since)
    lines.push("", `Since (Unix ms) · ${code(compared.since)}`);
  if (violations.length) {
    lines.push("", "| Method | Route | Field |", "| --- | --- | --- |");
    for (const v of violations.slice(0, LISTED))
      lines.push(
        `| ${code(String(v.method))} | ${code(String(v.route))} | ${code(String(v.path))} |`,
      );
    if (violations.length > LISTED)
      lines.push("", `…and ${violations.length - LISTED} more.`);
  }
  if (Array.isArray(value.missingScenarios) && value.missingScenarios.length) {
    lines.push("", "Missing scenario coverage");
    for (const name of value.missingScenarios.slice(0, LISTED))
      lines.push(`- ${code(String(name))}`);
  }
  if (Array.isArray(value.pendingRemovals) && value.pendingRemovals.length) {
    lines.push("", "Field watches still open");
    for (const r of value.pendingRemovals.slice(0, LISTED))
      lines.push(
        `- ${code(`${r.method} ${r.route}`)} · ${code(String(r.path))} · ${code(String(r.status))} · ${Number(r.judgedDays)} d`,
      );
  }
  if (unchecked.length) {
    lines.push("", "Not checked:");
    for (const entry of unchecked.slice(0, LISTED))
      lines.push(`- ${code(String(entry))}`);
    if (unchecked.length > LISTED)
      lines.push(`- …and ${unchecked.length - LISTED} more`);
  }
  lines.push(
    "",
    "Based on captured traffic only: flows nobody used in these releases are not covered.",
  );
  return `${lines.join("\n")}\n`;
}

/** Runs the check and returns the exit code; throws on bad input or a failed request. */
export async function runCheck(
  argv: string[],
  env: Record<string, string | undefined>,
  log: (text: string) => void = console.log,
) {
  const args = parseArgs(argv);
  const token = env.APIHERON_API_TOKEN;
  const base = env.APIHERON_URL;
  if (!token || !base)
    throw new Error("Set APIHERON_URL and APIHERON_API_TOKEN.");
  const url = new URL("/api/v1/check", base);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    throw new Error("Use HTTPS or local HTTP for APIHERON_URL.");
  const manifest = args.get("--manifest");
  const body = {
    baseline: args.get("--baseline"),
    ...(manifest
      ? { manifest: JSON.parse(await readFile(manifest, "utf8")) }
      : { current: args.get("--current") }),
    ...(args.has("--since") ? { since: Number(args.get("--since")) } : {}),
    ...(args.has("--scenario") ? { scenario: args.get("--scenario") } : {}),
  };
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(`Apiheron check returned HTTP ${response.status}.`);
  const result: unknown = await response.json();
  log(JSON.stringify(result, null, 2));
  const summary = checkSummary(result, {
    baseline: args.get("--baseline") ?? "",
    current: args.get("--current"),
    scenario: args.get("--scenario"),
    since: args.get("--since"),
    manifest,
  });
  const file = args.get("--summary");
  if (file) await writeFile(file, summary);
  // GitHub Actions shows this on the run page.
  if (env.GITHUB_STEP_SUMMARY)
    await appendFile(env.GITHUB_STEP_SUMMARY, summary);
  return checkExitCode(result);
}
