import type { WorkflowStatus } from "@/src/db/types";

const ALLOWED_TRANSITIONS: Record<WorkflowStatus, WorkflowStatus[]> = {
  REPORTED: ["MATCHED"],
  MATCHED: ["VERIFYING"],
  VERIFYING: ["VERIFIED", "VERIFYING"],
  VERIFIED: ["RETURNED"],
  RETURNED: [],
};

export function assertValidTransition(from: WorkflowStatus, to: WorkflowStatus): void {
  if (from === to) return;
  const allowed = ALLOWED_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    throw new Error(`Illegal workflow transition from ${from} to ${to}.`);
  }
}
