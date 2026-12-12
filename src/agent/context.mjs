/** Choose a projection before publishing it. Token counts trigger consideration,
 * while the actual provider body (including the source path) decides if it helps. */
import { maybeCompact } from "../compact.mjs";

export function planContext(history, options, serialize, limit) {
  const settings = {
    compactAtTokens: options.compactAtTokens,
    compactAtChars: options.compactAtChars,
    keepTurns: options.keepTurns,
    lastTokens: options.lastTokens,
    previousRevision: options.contextRevision,
    turnSizes: options.historyTurnSizes,
    artifactPath: options.contextArtifactPath?.(),
  };
  const candidate = maybeCompact(history, settings);
  if (!candidate.compacted) {
    const body = serialize(candidate.history);
    if (body.length <= limit) return { ...candidate, body };
    // The new prompt or schema can exhaust the wire limit even when the
    // preceding request reported few tokens. Respect the retained turn count.
    const fallback = maybeCompact(history, { ...settings, force: true });
    if (fallback.compacted) {
      const smaller = serialize(fallback.history);
      if (smaller.length <= limit) return { ...fallback, body: smaller };
    }
    return { ...candidate, body };
  }
  const current = maybeCompact(history, { previousRevision: settings.previousRevision, lastTokens: 0 });
  const original = serialize(current.history);
  const reduced = serialize(candidate.history);
  if (reduced.length >= original.length || reduced.length > limit) return { ...current, body: original };
  return { ...candidate, body: reduced };
}
