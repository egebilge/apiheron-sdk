import type { ScenarioEvent } from "./core/schema";
import { currentGroups } from "./groups";

export type Scenario = { scenario: string; scenarioRunId: string };
let active:
  | (Scenario & { startedAt: number; requestCount: number; recorded: boolean })
  | undefined;
let recording = false;
const finishedRuns: ScenarioEvent[] = [];
export function enableScenarioEvents() {
  recording = true;
}
export function drainScenarios() {
  return finishedRuns.splice(0);
}

/** Use a descriptive workflow name; names are sent to the collector. */
export function startScenario(name: string): string {
  const scenario = name.trim();
  if (
    !scenario ||
    scenario.length > 128 ||
    /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(scenario)
  )
    throw new RangeError("Scenario names must contain 1–128 characters.");
  const scenarioRunId =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  active = {
    scenario,
    scenarioRunId,
    startedAt: Date.now(),
    requestCount: 0,
    recorded: recording,
  };
  return scenarioRunId;
}

/** End the current workflow. Requests keep the scenario active when they started. */
export function endScenario(outcome: ScenarioEvent["outcome"] = "unknown") {
  if (!active) return;
  const { requestCount, recorded, ...run } = active;
  active = undefined;
  const finished = { ...run, endedAt: Date.now() };
  if (
    recorded &&
    requestCount <= 1_000_000 &&
    finished.endedAt >= finished.startedAt
  ) {
    if (finishedRuns.length >= 32) finishedRuns.shift();
    finishedRuns.push({ type: "scenario", ...finished, requestCount, outcome });
  }
  return finished;
}

/** Scope a sequential test or user flow, including failures. Browser state is shared across promises. */
export async function withScenario<T>(
  name: string,
  fn: () => T | Promise<T>,
): Promise<T> {
  if (active)
    throw new Error(
      "A scenario is already active. Run scenarios sequentially.",
    );
  const id = startScenario(name);
  let success = false;
  try {
    const value = await fn();
    success = true;
    return value;
  } finally {
    if (activeRun() === id) endScenario(success ? "completed" : "failed");
  }
}
const activeRun = () => active?.scenarioRunId;

export function currentScenario(): Scenario | undefined {
  return active
    ? { scenario: active.scenario, scenarioRunId: active.scenarioRunId }
    : undefined;
}

/** A paired adapter confirmed that this same request already has a capture. */
export function discountDuplicate(context?: Partial<Scenario> | null) {
  if (
    active &&
    context?.scenarioRunId === active.scenarioRunId &&
    active.requestCount > 0
  )
    active.requestCount--;
}

/** What a request takes along when it starts: the scenario and the groups. */
export type RequestContext = Partial<Scenario> & {
  groups?: Record<string, string>;
};
export function requestContext(): RequestContext {
  // Count starts, so dropped and still in-flight requests cannot look like a removal.
  if (active) active.requestCount++;
  const groups = currentGroups();
  return { ...currentScenario(), ...(groups && { groups }) };
}
