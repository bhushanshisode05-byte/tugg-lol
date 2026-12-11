/** A failed read is not an empty table or a genuine zero. Keep provider details out of public errors. */
export function assertAvailable(...results: { error?: unknown; data?: unknown }[]) {
  if (results.some((result) => result.error))
    throw new Error("Data is temporarily unavailable. Please try again.");
}

export function requireFact<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Data is temporarily unavailable. Please try again.");
  return value;
}
