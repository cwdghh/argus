/** Terminal composition. The CLI loads this module only for interactive runs. */
import { openConversation } from "../core/conversation.mjs";
import {
  Session, deleteSession, deletionStamp, listSessions, loadSession,
  nameError, newSessionName, renameSession, sanitizeName, sessionSummaries,
} from "../session/index.mjs";
import { MinimalTui } from "../tui.mjs";
import { TerminalTabs } from "./tabs.mjs";

function checkedName(name) {
  const safe = sanitizeName(name);
  if (!safe) throw new Error(nameError(name) ?? `invalid session name: ${name}`);
  return safe;
}

export async function startInteractive(config, { sessionName, cwd, modelOverride, open }) {
  const names = async () => (await listSessions()).map((session) => session.name);
  const sessionNames = await names();

  async function load(name, options) {
    const { conversation, blocks, prompts, warnings } = await openConversation(config, { name, ...options });
    return {
      sessionName: name, conversation, cwd: conversation.cwd, prompts,
      blocks: [...blocks, ...warnings.map((text) => ({ kind: "error", text }))],
    };
  }

  async function createTab(name, options) {
    const initial = await load(name, { modelOverride, ...options });
    return new MinimalTui(config, {
      defaultModel: config.model, sessionName: name, conversation: initial.conversation,
      initialBlocks: initial.blocks, initialPrompts: initial.prompts,
      sessionNames, listSessionNames: names, renameSession,
      newSession: async (requested, folder) => {
        const next = requested ? checkedName(requested) : newSessionName();
        if (await loadSession(next)) throw new Error("Session already exists. Use /open " + next);
        return { sessionName: next, session: new Session(next, config).restoreMetadata(null), cwd: folder };
      },
      listSessions: () => sessionSummaries(20),
      deletionStamp,
      deleteSession: (target, active, expected) => deleteSession(target, {
        exclude: active, expected, isOpen: () => tabs.matching(target),
      }),
      resumeSession: (next) => load(checkedName(next), { requireExisting: true }),
    });
  }

  const tui = await createTab(sessionName, { cwd, requireExisting: !!open });
  const tabs = new TerminalTabs(tui, (name, requested, current) =>
    createTab(name, { cwd: requested, fallbackCwd: current }));
  for (const name of open?.slice(1) ?? []) {
    if (!await tabs.matching(name)) tabs.add(await createTab(name, { requireExisting: true }));
  }
  tui.start();
}
