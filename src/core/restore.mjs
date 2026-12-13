/** Reconstruct editable drafts without modifying the messages replayed to the provider. */
import { verificationPrompt } from "../agent/evidence.mjs";
import { excludedPrompt } from "../agent/usage.mjs";
import { sessionData } from "../session/index.mjs";

function editablePrompt(message, blocks) {
  const checks = blocks?.at(-1)?.evidence?.checks;
  const suffix = Array.isArray(checks) && verificationPrompt("", checks);
  return suffix && message.content.endsWith(suffix)
    ? message.content.slice(0, -suffix.length) : message.content;
}

/** Restore editable prompts separately from exact provider replay. Only the
 * first message of a turn can carry the generated verification suffix. */
export function restoreConversation(data) {
  const session = sessionData(data);
  const prompts = [];
  const replacements = new Map();
  const choices = [];
  let number = 0;
  for (const { runId, messages, blocks, excludedDraft, unfinished } of data?.turns ?? []) {
    do { number++; } while (data.rewound?.has(number));
    const first = blocks?.[0];
    if (first?.kind === "user") replacements.set(first, { ...first, turnNumber: number });
    if (excludedPrompt(blocks?.at(-1)) && !messages?.length) {
      const text = excludedDraft ?? blocks?.[0]?.text;
      if (typeof text === "string") prompts.push(text);
      continue;
    }
    if (!Array.isArray(messages)) continue;
    for (const message of messages) {
      if (message.role !== "user" || typeof message.content !== "string") continue;
      let text = message.content;
      if (message === messages[0] && Array.isArray(blocks)) {
        text = editablePrompt(message, blocks);
        if (runId && !unfinished && !excludedPrompt(blocks.at(-1))) choices.push({ runId, text, number });
        if (text !== message.content && first?.kind === "user" && first.text === message.content) {
          replacements.set(first, { ...first, text, turnNumber: number });
        }
      }
      prompts.push(text);
    }
  }
  if (replacements.size) session.blocks = session.blocks.map((block) => replacements.get(block) ?? block);
  const draft = data?.rewindTurn?.messages?.[0];
  const rewindDraft = draft?.role === "user" && typeof draft.content === "string"
    ? editablePrompt(draft, data.rewindTurn.blocks) : "";
  const turnCount = (data?.turns?.length ?? 0) + (data?.rewound?.size ?? 0);
  return { ...session, prompts, choices, rewindDraft, turnCount };
}
