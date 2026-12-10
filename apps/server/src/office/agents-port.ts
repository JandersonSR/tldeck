// What the office may ask of the deck's agents. The office is created before the agents (app.ts), so it gets this
// narrow port later (OfficeService.attachAgents). The office delegates; it never runs code itself.
import type { Dispatcher } from '../agents/dispatcher.js';
import type { AgentRequest } from '../agents/requests-repo.js';
import type { RunDoc } from '../agents/runs-repo.js';
import type { AgentService } from '../agents/service.js';

export interface OfficeAgentsPort {
  /** Stores the request and wakes the dispatcher (triage → plan → approval in the deck). Returns the request id. */
  createRequest(doc: AgentRequest): Promise<string>;
  getRequest(id: string): Promise<AgentRequest | null>;
  /** The owner answers a triage question (and/or names the repo): back to triage. false unless the request is in needs_input. */
  answerRequest(id: string, patch: { answer?: string | undefined; repoHint?: string | undefined }): Promise<boolean>;
  getRun(id: string): Promise<RunDoc | null>;
  /** Starts the read-only AI review of a PR (the PENDING review on GitHub stays a click in the deck). Returns the run id. */
  startReview(input: { prUrl: string; title?: string | undefined }): Promise<{ id: string }>;
  /** Plan approved: starts the implementation (statusCode 429 when the concurrency limit is reached). */
  approveTask(id: string, notes?: string): Promise<void>;
  discardTask(id: string): Promise<void>;
  /** Draft PR only; the deck refuses repos on NO_LLM_TRACE_REPOS and protected branches. Never merges. */
  openTaskPr(id: string): Promise<{ url: string }>;
  /** docs/runbook finished in a scratch: copies the files to the private output folder (backup before overwriting). Nothing else is run. */
  applyToFolder(id: string): Promise<{ applied: string[] }>;
  resolveRepoPath(name: string): string | undefined;
  isNoLlmTrace(...names: Array<string | undefined>): boolean;
}

export function officeAgentsPort(agents: AgentService, dispatcher: Dispatcher): OfficeAgentsPort {
  return {
    createRequest: async doc => {
      const id = await agents.requests.create(doc);
      dispatcher.kick();
      return id;
    },
    getRequest: id => agents.requests.get(id),
    answerRequest: async (id, patch) => {
      const cur = await agents.requests.get(id);
      if (!cur || cur.status !== 'needs_input') return false;
      // Same as PATCH /api/agent-requests/:id; the claim makes a second answer a no-op.
      const claimed = await agents.requests.claim(id, 'needs_input', {
        status: 'triaging', question: '',
        ...(patch.answer ? { answers: [...cur.answers, patch.answer] } : {}),
        ...(patch.repoHint ? { repoHint: patch.repoHint } : {}),
      });
      if (claimed) dispatcher.kick();
      return claimed;
    },
    getRun: id => agents.get(id),
    startReview: input => agents.startReview(input),
    approveTask: (id, notes) => agents.approveTask(id, notes),
    discardTask: id => agents.discardTask(id),
    openTaskPr: id => agents.openTaskPr(id),
    applyToFolder: id => agents.applyToFolder(id),
    resolveRepoPath: name => agents.resolveRepoPath(name),
    isNoLlmTrace: (...names) => agents.isNoLlmTrace(...names),
  };
}
