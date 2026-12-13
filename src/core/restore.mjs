/** Reconstruct editable drafts without modifying the messages replayed to the provider. */
import { verificationPrompt } from "../agent/evidence.mjs";
import { excludedPrompt } from "../agent/usage.mjs";
import { sessionData } from "../session/index.mjs";

/** Restore editable prompts separately from exact provider replay. Only the
 * first message of a turn can carry the generated verification suffix. */
export function restoreConversation(data) {
  const session = sessionData(data);
  const prompts = [];
  const replacements = new Map();
  for (const { messages, blocks, excludedDraft } of data?.turns ?? []) {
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
        const checks = blocks.at(-1)?.evidence?.checks;
        const suffix = Array.isArray(checks) && verificationPrompt("", checks);
        if (suffix && text.endsWith(suffix)) {
          text = text.slice(0, -suffix.length);
          // Older sessions also stored the injected text in the display block.
          const first = blocks[0];
          if (first?.kind === "user" && first.text === message.content) replacements.set(first, { ...first, text });
        }
      }
      prompts.push(text);
    }
  }
  if (replacements.size) session.blocks = session.blocks.map((block) => replacements.get(block) ?? block);
  return { ...session, prompts };
}
