import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkExitCode,
  checkSummary,
  parseArgs,
  runCheck,
  SUMMARY_MARKER,
} from "../src/check";

const clear = { ok: true, violations: [], uncheckedEndpoints: [] };
const removed = {
  ok: false,
  violations: [
    { method: "GET", route: "api.example.com/users", path: "users[].name" },
  ],
  uncheckedEndpoints: [],
};

test("exit codes: clear, removed read field, anything else", () => {
  expect(checkExitCode(clear)).toBe(0);
  expect(checkExitCode(removed)).toBe(1);
  expect(checkExitCode({ ...clear, uncheckedEndpoints: ["GET x"] })).toBe(2);
  expect(checkExitCode({ ok: true })).toBe(2);
  expect(checkExitCode(null)).toBe(2);
});

test("arguments: baseline and exactly one of current or manifest", () => {
  expect(
    parseArgs(["--baseline", "a", "--current", "b"]).get("--current"),
  ).toBe("b");
  for (const argv of [
    ["--current", "b"],
    ["--baseline", "a"],
    ["--baseline", "a", "--current", "b", "--manifest", "m.json"],
    ["--baseline", "a", "--current", "--since"],
    ["--baseline", "a", "--current", "b", "--since", "yesterday"],
    ["--baseline", "a", "--current", "b", "--unknown", "x"],
  ])
    expect(() => parseArgs(argv)).toThrow();
});

test("the summary names the outcome and keeps observed text inert", () => {
  const text = checkSummary(
    {
      ...removed,
      violations: [
        {
          method: "GET",
          route: "x.com/a|b",
          path: "`@team` [link](https://e.vil)\nnext",
        },
      ],
    },
    { baseline: "r1", current: "r2" },
  );
  expect(text.startsWith(SUMMARY_MARKER)).toBe(true);
  expect(text).toContain("Failed");
  expect(text).toContain("x.com/a\\|b");
  // Inside one code span: no mention, no link, no new table row.
  expect(text).toContain("` @team  [link](https://e.vil) next`");
  expect(checkSummary(clear, { baseline: "r1", current: "r2" })).toContain(
    "Passed",
  );
  expect(
    checkSummary(
      { ...clear, uncheckedEndpoints: ["GET y"] },
      { baseline: "r1", manifest: "m.json" },
    ),
  ).toContain("Not enough evidence");
});

const dir = await mkdtemp(join(tmpdir(), "apiheron-check-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

test("reports missing flows and pending field watches in PR summaries", () => {
  const data = {
    ...clear,
    missingScenarios: ["refund"],
    pendingRemovals: [
      {
        method: "GET",
        route: "/orders",
        path: "discount",
        status: "waiting",
        judgedDays: 7,
      },
    ],
  };
  expect(checkExitCode(data)).toBe(2);
  const text = checkSummary(data, { baseline: "v1", scenario: "checkout" });
  for (const value of ["refund", "checkout", "discount", "waiting", "7 d"])
    expect(text).toContain(value);
});
test("runs against the API, writes the summary and refuses plain HTTP", async () => {
  let body: unknown;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      expect(request.headers.get("authorization")).toBe("Bearer t");
      body = await request.json();
      return Response.json(removed);
    },
  });
  const summary = join(dir, "summary.md");
  const step = join(dir, "step.md");
  const code = await runCheck(
    [
      "--baseline",
      "r1",
      "--current",
      "r2",
      "--since",
      "5",
      "--summary",
      summary,
    ],
    {
      APIHERON_URL: `http://127.0.0.1:${server.port}`,
      APIHERON_API_TOKEN: "t",
      GITHUB_STEP_SUMMARY: step,
    },
    () => {},
  );
  server.stop();
  expect(code).toBe(1);
  expect(body).toEqual({ baseline: "r1", current: "r2", since: 5 });
  expect(await readFile(summary, "utf8")).toContain("users[].name");
  expect(await readFile(step, "utf8")).toContain("Failed");
  await expect(
    runCheck(["--baseline", "a", "--current", "b"], {
      APIHERON_URL: "http://example.com",
      APIHERON_API_TOKEN: "t",
    }),
  ).rejects.toThrow("HTTPS");
});
