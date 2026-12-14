import { expect, test } from "bun:test";
import {
  drainScenarios,
  enableScenarioEvents,
  endScenario,
  requestContext,
  startScenario,
  withScenario,
} from "../src/scenario";

test("end markers distinguish explicit successful zero calls, failures and unconfirmed runs", async () => {
  enableScenarioEvents();
  const id = startScenario("pay");
  requestContext();
  endScenario();
  await expect(
    withScenario("pay", async () => {
      throw new Error("aborted");
    }),
  ).rejects.toThrow();
  expect(await withScenario("pay", () => 42)).toBe(42);
  expect(
    drainScenarios().map((r) => [
      r.outcome,
      r.requestCount,
      r.scenarioRunId === id,
    ]),
  ).toEqual([
    ["unknown", 1, true],
    ["failed", 0, false],
    ["completed", 0, false],
  ]);
  expect(drainScenarios()).toEqual([]);
});
