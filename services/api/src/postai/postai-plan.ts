import { randomUUID } from "node:crypto";
import type {
  PostAIPlan,
  PostAIStep,
  PostAIStepState,
  PostAIPlanState,
} from "../../../../packages/shared/src/postai.js";

/**
 * Creates a new structured PostAIPlan with initialized step IDs and pending states.
 */
export function createPlan(
  conversationId: string,
  title: string,
  goal: string,
  stepsInput: Array<Omit<PostAIStep, "id" | "state" | "result" | "error" | "startedAt" | "completedAt">>,
): PostAIPlan {
  const now = new Date().toISOString();
  const planId = `plan_${randomUUID().replace(/-/g, "")}`;

  const steps: PostAIStep[] = stepsInput.map((s, idx) => ({
    ...s,
    id: `step_${idx + 1}_${randomUUID().slice(0, 8)}`,
    stepNumber: s.stepNumber || idx + 1,
    state: "pending",
  }));

  return {
    id: planId,
    conversationId,
    title,
    goal,
    state: "draft",
    steps,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Validates the dependency Directed Acyclic Graph (DAG) of a plan.
 * Checks for missing dependency IDs, duplicate step numbers, and cyclic dependencies.
 */
export function validatePlanDAG(plan: PostAIPlan): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const stepIds = new Set<string>(plan.steps.map((s) => s.id));
  const stepNumbers = new Set<number>();

  if (plan.steps.length === 0) {
    errors.push("Plan must contain at least one step.");
    return { valid: false, errors };
  }

  for (const step of plan.steps) {
    if (!step.toolName || step.toolName.trim() === "") {
      errors.push(`Step ${step.id} has no toolName specified.`);
    }

    if (stepNumbers.has(step.stepNumber)) {
      errors.push(`Duplicate step number ${step.stepNumber} found.`);
    }
    stepNumbers.add(step.stepNumber);

    for (const depId of step.dependencies) {
      if (!stepIds.has(depId)) {
        errors.push(`Step ${step.id} references non-existent dependency ${depId}.`);
      }
      if (depId === step.id) {
        errors.push(`Step ${step.id} cannot depend on itself.`);
      }
    }
  }

  // Cycle detection via DFS
  const visited = new Map<string, "unvisited" | "visiting" | "visited">();
  for (const step of plan.steps) {
    visited.set(step.id, "unvisited");
  }

  const stepMap = new Map<string, PostAIStep>(plan.steps.map((s) => [s.id, s]));

  function hasCycle(stepId: string): boolean {
    visited.set(stepId, "visiting");
    const step = stepMap.get(stepId);
    if (step) {
      for (const depId of step.dependencies) {
        const depStatus = visited.get(depId);
        if (depStatus === "visiting") {
          return true; // Cycle detected
        }
        if (depStatus === "unvisited" && hasCycle(depId)) {
          return true;
        }
      }
    }
    visited.set(stepId, "visited");
    return false;
  }

  for (const step of plan.steps) {
    if (visited.get(step.id) === "unvisited") {
      if (hasCycle(step.id)) {
        errors.push("Cyclic dependency detected in execution plan DAG.");
        break;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Identifies steps ready to execute (all dependencies completed, state is pending).
 */
export function getNextExecutableSteps(plan: PostAIPlan): PostAIStep[] {
  const completedStepIds = new Set<string>(
    plan.steps.filter((s) => s.state === "completed").map((s) => s.id),
  );

  return plan.steps.filter((step) => {
    if (step.state !== "pending") {
      return false;
    }
    return step.dependencies.every((depId) => completedStepIds.has(depId));
  });
}

/**
 * Immutably updates a step's state and timestamps.
 */
export function updateStepStatus(
  plan: PostAIPlan,
  stepId: string,
  state: PostAIStepState,
  options?: {
    result?: unknown;
    error?: string | undefined;
    artifactIds?: string[] | undefined;
  },
): PostAIPlan {
  const now = new Date().toISOString();
  const updatedSteps = plan.steps.map((step) => {
    if (step.id !== stepId) {
      return step;
    }

    const updated: PostAIStep = {
      ...step,
      state,
      startedAt: state === "running" ? step.startedAt || now : step.startedAt,
      completedAt:
        state === "completed" || state === "failed" || state === "skipped"
          ? now
          : step.completedAt,
    };

    if (options && "result" in options) {
      updated.result = options.result;
    }
    if (options && "error" in options) {
      updated.error = options.error;
    }
    if (options && options.artifactIds) {
      updated.artifactIds = options.artifactIds;
    }

    return updated;
  });

  // Re-derive overall plan state
  let overallState: PostAIPlanState = plan.state;
  if (updatedSteps.some((s) => s.state === "failed")) {
    overallState = "failed";
  } else if (updatedSteps.every((s) => s.state === "completed" || s.state === "skipped")) {
    overallState = "completed";
  } else if (updatedSteps.some((s) => s.state === "awaiting_approval")) {
    overallState = "awaiting_approval";
  } else if (updatedSteps.some((s) => s.state === "running")) {
    overallState = "in_progress";
  }

  return {
    ...plan,
    state: overallState,
    steps: updatedSteps,
    updatedAt: now,
  };
}

/**
 * Checks if all steps in the plan have successfully completed.
 */
export function isPlanCompleted(plan: PostAIPlan): boolean {
  return (
    plan.steps.length > 0 &&
    plan.steps.every((s) => s.state === "completed" || s.state === "skipped")
  );
}

/**
 * Checks if any step in the plan has failed.
 */
export function isPlanFailed(plan: PostAIPlan): boolean {
  return plan.steps.some((s) => s.state === "failed");
}

/**
 * Checks if any step is awaiting human approval.
 */
export function isPlanBlockedOnApproval(plan: PostAIPlan): boolean {
  return plan.steps.some((s) => s.state === "awaiting_approval") || plan.state === "awaiting_approval";
}
