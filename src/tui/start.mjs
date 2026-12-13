/** Terminal composition. The CLI loads this module only for interactive runs. */
import { realpath } from "node:fs/promises";
import { openConversation } from "../core/conversation.mjs";
import {
  Session, activitySnapshot, deleteSession, deletionStamp, listSessions, loadSession,
  nameError, newSessionName, renameSession, sanitizeName, savedProjects, scanSessionMeta, sessionSummaries,
} from "../session/index.mjs";
import { MinimalTui } from "../tui.mjs";
import { TerminalTabs } from "./tabs.mjs";

function checkedName(name) {
  const safe = sanitizeName(name);
  if (!safe) throw new Error(nameError(name) ?? `invalid session name: ${name}`);
  return safe;
}

export async function startInteractive(config, options) {
  const tabs = await createTerminalTabs(config, options);
  await options.onReady?.(tabs.active.conversation);
  tabs.active.start();
}

/** Resolve all requested tabs before taking over the terminal or sending a prompt. */
export async function createTerminalTabs(config, { sessionName, cwd, modelOverride, open }) {
  const names = async () => (await listSessions()).map((session) => session.name);
  const sessionNames = await names();

  async function load(config, name, options) {
    const { conversation, blocks, prompts, warnings } = await openConversation(config, { name, ...options });
    return {
      sessionName: name, conversation, cwd: conversation.cwd, prompts,
      blocks: [...blocks, ...warnings.map((text) => ({ kind: "error", text }))],
    };
  }

  async function createTab(name, options, readOnlyRoot) {
    const local = readOnlyRoot ? { ...config, readOnlyRoot } : config;
    const initial = await load(local, name, { modelOverride, ...options });
    return new MinimalTui(local, {
      defaultModel: config.model, sessionName: name, conversation: initial.conversation,
      initialBlocks: initial.blocks, initialPrompts: initial.prompts,
      sessionNames, listSessionNames: names, renameSession,
      newSession: async (requested, folder) => {
        const next = requested ? checkedName(requested) : newSessionName();
        if (await loadSession(next)) throw new Error("Session already exists. Use /open " + next);
        return { sessionName: next, session: new Session(next, local).restoreMetadata(null), cwd: folder };
      },
      listSessions: () => sessionSummaries(20),
      deletionStamp,
      deleteSession: (target, active, expected) => deleteSession(target, {
        exclude: active, expected, isOpen: () => tabs.matching(target),
      }),
      resumeSession: (next) => load(local, checkedName(next), { requireExisting: true }),
    });
  }

  async function initial({ name, folder }) {
    const path = folder ? await realpath(folder) : cwd;
    if (config.readOnlyRoot && path && path !== config.readOnlyRoot) {
      throw new Error("Read-only tabs stay in the launch project.");
    }
    return createTab(name, { cwd: path, requireExisting: !!open && !folder });
  }

  const tui = await initial(open?.[0] ?? { name: sessionName });
  const tabs = new TerminalTabs(tui, (name, requested, current, root, requireExisting) =>
    createTab(name, { cwd: requested, fallbackCwd: current, requireExisting }, root), {
    list: (root) => root ? savedProjects(root) : listSessions(),
    activitySnapshot,
    project: async (name) => (await scanSessionMeta(name)).cwd ?? null,
  });
  for (const entry of open?.slice(1) ?? []) {
    const existing = await tabs.matching(entry.name);
    if (!existing) tabs.add(await initial(entry));
    else if (entry.folder && existing.cwd !== await realpath(entry.folder)) {
      throw new Error("Conflicting --open targets for " + entry.name);
    }
  }
  return tabs;
}
