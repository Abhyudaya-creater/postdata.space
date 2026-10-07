import { randomUUID } from "node:crypto";
import type {
  PostAIArtifact,
  PostAIExecution,
  PostAIExecutionLog,
  PostAIPlan,
  PostAIStep,
  PostAIState,
} from "../../../../packages/shared/src/postai.js";
import type { PostAIExecutionContext, PostAISessionStore } from "./postai-types.js";
import { PostAIToolRegistry } from "./postai-tools.js";
import {
  getNextExecutableSteps,
  updateStepStatus,
  validatePlanDAG,
  isPlanCompleted,
  isPlanFailed,
} from "./postai-plan.js";

export type OrchestratorRunResult = {
  ok: boolean;
  state: PostAIState;
  execution: PostAIExecution;
  plan: PostAIPlan;
  artifacts: PostAIArtifact[];
  error?: string | undefined;
};

/**
 * PostAI Orchestrator: State Machine & Autonomous Analytical Workflow Engine
 */
export class PostAIOrchestrator {
  private toolRegistry: PostAIToolRegistry;
  private sessionStore: PostAISessionStore;

  constructor(sessionStore: PostAISessionStore, toolRegistry = new PostAIToolRegistry()) {
    this.sessionStore = sessionStore;
    this.toolRegistry = toolRegistry;
  }

  getToolRegistry(): PostAIToolRegistry {
    return this.toolRegistry;
  }

  /**
   * Executes a plan through the PostAI state machine.
   */
  async runPlan(
    plan: PostAIPlan,
    context: PostAIExecutionContext,
    autoApprove = false,
  ): Promise<OrchestratorRunResult> {
    const executionId = `exec_${randomUUID().replace(/-/g, "")}`;
    const now = new Date().toISOString();
    const logs: PostAIExecutionLog[] = [];
    const createdArtifacts: PostAIArtifact[] = [];

    const execution: PostAIExecution = {
      id: executionId,
      planId: plan.id,
      conversationId: context.conversationId,
      state: "PLANNING",
      startedAt: now,
      logs,
    };

    const addLog = (level: "info" | "warn" | "error", message: string, stepId?: string, toolName?: string) => {
      logs.push({
        timestamp: new Date().toISOString(),
        level,
        message,
        ...(stepId ? { stepId } : {}),
        ...(toolName ? { toolName } : {}),
      });
    };

    addLog("info", `Starting analytical plan: '${plan.title}'`);

    // 1. Validate Plan DAG
    const validation = validatePlanDAG(plan);
    if (!validation.valid) {
      const errMsg = `Plan DAG validation failed: ${validation.errors.join("; ")}`;
      addLog("error", errMsg);
      execution.state = "FAILED";
      execution.completedAt = new Date().toISOString();
      await this.sessionStore.saveExecution(execution, context.ownerSubject);

      const failedPlan = {
        ...plan,
        state: "failed" as const,
        updatedAt: new Date().toISOString(),
      };
      await this.sessionStore.savePlan(failedPlan, context.ownerSubject);
      await this.sessionStore.updateConversation(context.conversationId, context.ownerSubject, { state: "FAILED" });

      return {
        ok: false,
        state: "FAILED",
        execution,
        plan: failedPlan,
        artifacts: [],
        error: errMsg,
      };
    }

    let currentPlan = plan;
    execution.state = "EXECUTING";
    await this.sessionStore.updateConversation(context.conversationId, context.ownerSubject, {
      state: "EXECUTING",
      currentPlanId: currentPlan.id,
    });

    // 2. Step execution loop
    while (!isPlanCompleted(currentPlan) && !isPlanFailed(currentPlan)) {
      const nextSteps = getNextExecutableSteps(currentPlan);
      if (nextSteps.length === 0) {
        // No executable steps available (either all done, blocked, or circular dead-lock)
        break;
      }

      for (const step of nextSteps) {
        const tool = this.toolRegistry.getTool(step.toolName);
        if (!tool) {
          const errMsg = `Tool '${step.toolName}' is not registered.`;
          addLog("error", errMsg, step.id, step.toolName);
          currentPlan = updateStepStatus(currentPlan, step.id, "failed", { error: errMsg });
          break;
        }

        // Check if approval is required
        const needsApproval = (step.requiresApproval || tool.definition.requiresApproval) && !autoApprove;
        const isStepApproved = currentPlan.approval?.status === "approved" &&
          (!currentPlan.approval.stepId || currentPlan.approval.stepId === step.id);

        if (needsApproval && !isStepApproved) {
          addLog("info", `Step '${step.title}' requires human approval before execution.`, step.id, step.toolName);
          currentPlan = updateStepStatus(currentPlan, step.id, "awaiting_approval");
          execution.state = "AWAITING_APPROVAL";
          execution.currentStepId = step.id;

          await this.sessionStore.savePlan(currentPlan, context.ownerSubject);
          await this.sessionStore.saveExecution(execution, context.ownerSubject);
          await this.sessionStore.updateConversation(context.conversationId, context.ownerSubject, {
            state: "AWAITING_APPROVAL",
          });

          return {
            ok: true,
            state: "AWAITING_APPROVAL",
            execution,
            plan: currentPlan,
            artifacts: createdArtifacts,
          };
        }

        // Execute Step
        addLog("info", `Executing step ${step.stepNumber}: '${step.title}' with tool '${step.toolName}'`, step.id, step.toolName);
        currentPlan = updateStepStatus(currentPlan, step.id, "running");
        execution.currentStepId = step.id;

        const toolResult = await tool.execute(context, step.toolInput);

        if (!toolResult.ok) {
          const errMsg = toolResult.message || toolResult.error || "Step execution failed.";
          addLog("error", `Step ${step.stepNumber} failed: ${errMsg}`, step.id, step.toolName);
          currentPlan = updateStepStatus(currentPlan, step.id, "failed", { error: errMsg });
          execution.state = "FAILED";
          break;
        }

        // Process Artifacts
        const stepArtifactIds: string[] = [];
        if (toolResult.artifacts && toolResult.artifacts.length > 0) {
          for (const art of toolResult.artifacts) {
            const enrichedArt: PostAIArtifact = {
              ...art,
              conversationId: context.conversationId,
              stepId: step.id,
            };
            await this.sessionStore.saveArtifact(enrichedArt, context.ownerSubject);
            createdArtifacts.push(enrichedArt);
            stepArtifactIds.push(enrichedArt.id);
            addLog("info", `Generated artifact [${enrichedArt.type}]: '${enrichedArt.title}'`, step.id, step.toolName);
          }
        }

        addLog("info", `Step ${step.stepNumber} completed successfully.`, step.id, step.toolName);
        currentPlan = updateStepStatus(currentPlan, step.id, "completed", {
          result: toolResult.data,
          artifactIds: stepArtifactIds,
        });
      }
    }

    // 3. Post-execution validation state
    execution.state = "VALIDATING";
    addLog("info", "Validating final analytical outputs and generated artifacts.");

    const finalState: PostAIState = isPlanCompleted(currentPlan) ? "COMPLETED" : "FAILED";
    execution.state = finalState;
    execution.completedAt = new Date().toISOString();

    addLog(finalState === "COMPLETED" ? "info" : "error", `Analytical plan ${finalState.toLowerCase()}.`);

    await this.sessionStore.savePlan(currentPlan, context.ownerSubject);
    await this.sessionStore.saveExecution(execution, context.ownerSubject);
    await this.sessionStore.updateConversation(context.conversationId, context.ownerSubject, {
      state: finalState,
      currentPlanId: currentPlan.id,
    });

    return {
      ok: finalState === "COMPLETED",
      state: finalState,
      execution,
      plan: currentPlan,
      artifacts: createdArtifacts,
      error: finalState === "FAILED" ? "One or more steps in the plan failed." : undefined,
    };
  }
}
