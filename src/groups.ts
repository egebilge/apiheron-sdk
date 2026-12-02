import { GROUP_TYPE, INGEST_LIMITS } from "./core/limits";
import { diagnostics } from "./diagnostics";
import { isPersonalValue } from "./mask";

export type GroupName = { type: string; key: string; name: string };
/** `init({ groups })`: a key, or a key with its display name. */
export type GroupInput =
  | string
  | number
  | { key: string | number; name?: string };

/** Type to key; each request takes a copy when it starts. */
const current = new Map<string, string>();
/** Names waiting for an accepted batch, by `type\0key`. */
const unsent = new Map<string, GroupName>();
/** Names the collector already accepted in this page session. */
const delivered = new Map<string, string>();
// ponytail: a page that never reaches the collector stops queueing names here.
const MAX_UNSENT = 1000;

/** Why `setGroup` ignores this input; null when it is valid. */
function problem(type: unknown, key: unknown): string | null {
  if (typeof type !== "string" || !GROUP_TYPE.test(type))
    return "type must match /^[a-z][a-z0-9_]{0,31}$/";
  if (key === null) return null;
  if (typeof key !== "string" && typeof key !== "number")
    return "key must be a string or number";
  const id = String(key);
  if (!id || id.length > INGEST_LIMITS.groupKeyLength)
    return "key must have 1-128 characters";
  if (!current.has(type) && current.size >= INGEST_LIMITS.groupTypes)
    return "at most 5 group types";
  return null;
}

/**
 * The group the app is in from now on, e.g. `setGroup("company", 42, "Acme")`.
 * Requests that start afterwards carry it. A `null` key removes the type.
 * The name is shown in Apiheron instead of the key; it is not sent when it
 * looks like personal data (an e-mail, a phone or card number). Never throws.
 */
export function setGroup(
  type: string,
  key: string | number | null,
  name?: string,
): void {
  try {
    const reason = problem(type, key);
    if (reason) {
      console.debug(`[apiheron] setGroup ignored: ${reason}`);
      return;
    }
    if (key === null) {
      current.delete(type);
      return;
    }
    const id = String(key);
    current.set(type, id);
    if (typeof name !== "string") return;
    const text = name.trim().slice(0, INGEST_LIMITS.groupNameLength);
    if (!text || isPersonalValue(text)) return;
    const ref = `${type}\0${id}`;
    if (
      unsent.has(ref) ||
      (delivered.get(ref) !== text && unsent.size < MAX_UNSENT)
    )
      unsent.set(ref, { type, key: id, name: text });
  } catch {
    diagnostics.errors++;
  }
}

/** Requests that start afterwards no longer carry this group type. */
export function clearGroup(type: string): void {
  try {
    current.delete(type);
  } catch {
    diagnostics.errors++;
  }
}

/** `init({ groups })`. */
export function setGroups(groups: Record<string, GroupInput> | undefined) {
  try {
    if (!groups || typeof groups !== "object") return;
    for (const [type, value] of Object.entries(groups)) {
      if (value !== null && typeof value === "object")
        setGroup(type, value.key, value.name);
      else setGroup(type, value);
    }
  } catch {
    diagnostics.errors++;
  }
}

/** The groups a request starting now carries; undefined when there are none. */
export function currentGroups(): Record<string, string> | undefined {
  return current.size ? Object.fromEntries(current) : undefined;
}

/** Names for the next batch, at most `INGEST_LIMITS.groupNames`. */
export function unsentGroupNames(): GroupName[] {
  return [...unsent.values()].slice(0, INGEST_LIMITS.groupNames);
}

/** The batch carrying these names was accepted. */
export function groupNamesDelivered(names: GroupName[]) {
  for (const { type, key, name } of names) {
    const ref = `${type}\0${key}`;
    delivered.set(ref, name);
    // A rename that arrived meanwhile still waits for its own batch.
    if (unsent.get(ref)?.name === name) unsent.delete(ref);
  }
}
