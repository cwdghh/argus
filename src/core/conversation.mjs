/** One in-process conversation. No terminal, signal handlers or global current session. */
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { checksPassed, summarizeEvidence } from "../agent/evidence.mjs";
import { excludedPrompt, lastRequestUsage } from "../agent/usage.mjs";
import { turnReview } from "../review.mjs";
import { Session, checkProject, loadSession, sessionActivity } from "../session/index.mjs";
import { restoreConversation } from "./restore.mjs";
import { runRecordedTurn } from "./turn.mjs";

function continuationPrompt(parent, prompt) {
  const decision = parent.resolution;
  const checks = summarizeEvidence({ checks: parent.evidence?.checks?.filter((check) => check.required) });
  const note = decision === "retry" ? "The user chose retry. Inspect existing effects before repeating anything."
    : decision === "abandon" ? "The user chose abandon. Do not repeat the uncertain attempt." : "";
  return ["Continue the previous task from recorded progress.",
    "Inspect the current workspace and do not repeat completed tool actions.", note,
    checks && "Prior verification (historical only): " + checks, prompt].filter(Boolean).join(" ");
}

function requireDirectory(path) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Project folder unavailable: " + path + ". Inspect history with --trail or --review.");
  }
}

/** Load once, preserving the reader's revision stamp for the first write. */
export async function openConversation(config, {
  name, session = name ? new Session(name, config) : null, cwd, fallbackCwd, requireExisting = false,
  modelOverride,
} = {}) {
  // A live run has a durable prefix too. Do not offer crash recovery or
  // continuation while a writer is still publishing that conversation.
  if (session?.file) {
    const state = await sessionActivity(session.file);
    if (state !== "saved") {
      throw new Error("Session " + session.name + " is " + state +
        ". Wait for the other writer or use a different name. Check argus --sessions.");
    }
  }
  const data = session ? await loadSession(session.name) : null;
  if (requireExisting && !data) throw new Error("session not found: " + name);
  const saved = restoreConversation(data);
  if (data && !saved.cwd && saved.model && !cwd && !config.readOnlyRoot) {
    throw new Error("No saved project for " + session.name + ". Use --cwd or --open " + session.name + "=folder.");
  }
  const target = cwd ?? config.readOnlyRoot ?? saved.cwd ?? fallbackCwd ?? process.cwd();
  if (config.readOnlyRoot) checkProject(config.readOnlyRoot, target);
  if (cwd || config.readOnlyRoot) checkProject(target, saved.cwd, config.readOnlyRoot ? undefined : name);
  requireDirectory(target);
  session?.restoreMetadata?.(data?.meta);
  const model = modelOverride || saved.model || config.model;
  const conversation = new Conversation({ ...config, model }, {
    ...saved, session, cwd: target, unfinishedRuns: data?.meta?.unfinishedRuns,
    pendingSteering: data?.meta?.pendingSteering,
  });
  return { conversation, blocks: saved.blocks, prompts: saved.prompts, warnings: saved.warnings };
}

export class RecoveryError extends Error {}

export class Conversation {
  #running = false;
  activeRunId = null;
  recoveryRequired = false;

  constructor(config, state = {}) {
    this.config = { ...config };
    this.session = state.session ?? null;
    this.cwd = state.cwd ?? config.readOnlyRoot ?? process.cwd();
    this.#replay(state);
  }

  #replay(state) {
    this.choices = state.choices ?? [];
    this.turnCount = state.turnCount ?? 0;
    this.rewindDraft = state.rewindDraft ?? "";
    this.history = state.history ?? [];
    this.turnSizes = state.turnSizes ?? [];
    this.contextRevision = state.contextRevision ?? null;
    this.unfinishedRuns = state.unfinishedRuns ?? [];
    this.pendingSteering = state.pendingSteering ?? [];
    this.lastTurn = state.blocks?.findLast((block) => block.kind === "timing" && !excludedPrompt(block));
    this.lastUsage = lastRequestUsage(this.lastTurn);
  }

  get unresolved() {
    return this.unfinishedRuns.findLast((run) => run.uncertainCalls?.length && !run.resolution);
  }

  get continuation() {
    const pending = this.unresolved ?? this.unfinishedRuns.findLast((run) => run.resolution !== "continued");
    if (pending) return pending;
    const turn = this.lastTurn;
    if (!turn?.outcome) return null;
    if (turn.outcome !== "completed") return turn;
    const required = turn.evidence?.checks?.filter((check) => check.required);
    return required?.length && !checksPassed(required) ? turn : null;
  }

  async rewind(runId) {
    if (this.#running || !this.session?.rewind || this.recoveryRequired ||
        this.pendingSteering.length || !this.choices.some((choice) => choice.runId === runId)) {
      throw new RecoveryError("Rewind requires a saved idle turn without pending recovery or steering.");
    }
    this.#running = true;
    try {
      const data = await this.session.rewind(runId);
      const restored = restoreConversation(data);
      this.#replay({ ...restored, unfinishedRuns: data.meta.unfinishedRuns, pendingSteering: data.meta.pendingSteering });
      return restored;
    } catch (error) {
      if (error.code === "STALE_SESSION") this.recoveryRequired = true;
      throw error;
    } finally {
      this.#running = false;
    }
  }

  async setModel(model) {
    if (this.#running) throw new Error("Wait for the active turn before changing models.");
    if (!model?.trim()) throw new Error("model name required");
    this.#running = true;
    try {
      await this.session?.setCwd?.(this.cwd);
      await this.session?.setModel(model);
      this.config.model = model;
    } finally {
      this.#running = false;
    }
  }

  async steer(text) {
    const instruction = text.trim();
    if (!instruction || instruction.length > 4096 || this.pendingSteering.length >= 8 ||
        !this.activeRunId || !this.session?.queueSteering) {
      throw new Error("steering needs an active saved run, 1–4096 characters, and fewer than 8 queued instructions");
    }
    const item = { id: randomUUID(), runId: this.activeRunId, text: instruction };
    await this.session.queueSteering(item.runId, item.id, item.text);
    this.pendingSteering.push(item);
    return item.id;
  }

  async cancelSteering(id) {
    const item = this.pendingSteering.find((entry) => entry.id === id);
    if (!item) throw new Error("no queued steering matches that ID");
    await this.#settleSteering(item, "cancelled");
  }

  async #settleSteering(item, state) {
    await this.session.settleSteering(item.runId, item.id, state);
    this.pendingSteering = this.pendingSteering.filter((queued) => queued.id !== item.id);
  }

  async resolve(decision) {
    const target = this.unresolved;
    if (!target || !this.session?.resolveRun) throw new Error("no unresolved tool attempt in this session");
    await this.session.resolveRun(target.runId, decision);
    target.resolution = decision;
    return target.runId;
  }

  /** The caller gets events as they arrive. Advance replay state only after publication. */
  async submit(text, { continueRun = false, resolution, displayPrompt, ...options } = {}) {
    if (this.#running) throw new Error("A turn or model change is already running in this conversation.");
    if (this.recoveryRequired) throw new RecoveryError("Reopen the saved conversation before continuing.");
    this.#running = true;
    try {
      const parent = continueRun ? this.continuation : null;
      if (continueRun && !parent?.runId) throw new RecoveryError("no unfinished run to continue in this session");
      if (resolution) {
        if (!parent?.uncertainCalls?.length) throw new RecoveryError("a decision requires an uncertain tool attempt");
        if (parent.resolution && parent.resolution !== resolution) throw new RecoveryError("a different resolution was already recorded");
        if (!parent.resolution) await this.resolve(resolution);
      }
      if (this.unresolved) {
        throw new RecoveryError(`run ${this.unresolved.runId} has uncertain tool effects`);
      }

      // Only an explicit continuation can carry requirements across turns.
      // Results and permissions never carry over. A new list replaces the old one.
      if (parent && !options.verifyCommands?.length) {
        const required = parent.evidence?.checks?.filter((check) => check.required);
        if (required?.length) {
          if (this.config.readOnlyRoot || parent.evidence.verificationCwd !== this.cwd) {
            throw new RecoveryError("Cannot carry checks into this directory or read-only mode. Set verification explicitly here or start a new prompt.");
          }
          options.verifyCommands = required.map((check) => check.command);
        }
      }

      const followUpIds = new Set(this.pendingSteering.map((item) => item.id));
      const queued = this.pendingSteering.map((item) => item.text).join("\n");
      const prompt = continueRun ? continuationPrompt(parent, text) : text;
      const input = queued && !prompt.startsWith(queued) ? queued + "\n" + prompt : prompt;
      const record = await runRecordedTurn(this.config, this.history, input, {
        ...options, session: this.session, cwd: this.cwd, lastUsage: this.lastUsage,
        onStarted: (id) => {
          this.activeRunId = id;
          return options.onStarted?.(id);
        },
        contextRevision: this.contextRevision, historyTurnSizes: this.turnSizes,
        displayPrompt: input === text ? displayPrompt : input,
        parentRunId: parent?.runId, followUpIds: [...followUpIds],
        takeSteering: () => this.pendingSteering.filter((item) => !followUpIds.has(item.id)),
        markSteeringApplied: (item) => this.#settleSteering(item, "applied"),
      });
      const { result, timing } = record;
      this.cwd = result.cwd;
      this.contextRevision = result.contextRevision;
      this.turnCount++;
      if (!excludedPrompt(timing)) {
        if (result.messages.length && this.session) this.choices.push({ runId: timing.runId, text: input, number: this.turnCount });
        this.rewindDraft = "";
        this.history.push(...result.messages);
        if (result.messages.length) this.turnSizes.push(result.messages.length);
        this.lastTurn = timing;
        this.lastUsage = timing.usage;
        this.pendingSteering = this.pendingSteering.filter((item) => !followUpIds.has(item.id));
        if (parent && this.unfinishedRuns.includes(parent)) parent.resolution = "continued";
      }
      const report = turnReview(timing, { session: this.session?.name, answer: result.finalText });
      return { ...record, report };
    } catch (error) {
      if (this.activeRunId || error.code === "STALE_SESSION") this.recoveryRequired = true;
      throw error;
    } finally {
      this.activeRunId = null;
      this.#running = false;
    }
  }
}
