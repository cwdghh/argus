/** One owner for /steer in both idle and active TUI modes. */

function clearActiveDraft(tui, active) {
  if (!active) return;
  tui.editor.buffer = "";
  tui.editor.cursor = 0;
}

export async function handleSteeringInput(tui, rawText, active) {
  const instruction = rawText.trim();
  if (instruction === "list") {
    tui.pushBlock({ kind: "assistant", text: tui.steeringQueue.length
      ? tui.steeringQueue.map((item) => `${item.id.slice(0, 8)} — ${item.text}`).join("\n")
      : "No queued steering." });
    clearActiveDraft(tui, active);
    return;
  }

  if (instruction.startsWith("cancel ")) {
    const prefix = instruction.slice(7).trim();
    const item = prefix && tui.steeringQueue.find((queued) => queued.id.startsWith(prefix));
    if (!item) {
      tui.pushBlock({ kind: "error", text: "no queued steering matches that ID" });
      return;
    }
    try {
      await tui.conversation.cancelSteering(item.id);
      clearActiveDraft(tui, active);
      tui.pushBlock({ kind: "result", ok: true, summary: `steering cancelled (${item.id.slice(0, 8)})` });
    } catch (error) {
      tui.pushBlock({ kind: "error", text: `could not cancel steering: ${error.message}` });
    }
    return;
  }

  if (!active) {
    tui.pushBlock({ kind: "error", text: "use /steer <text> while Argus is working" });
    return;
  }
  try {
    const id = await tui.conversation.steer(instruction);
    clearActiveDraft(tui, active);
    tui.pushBlock({ kind: "result", ok: true, summary: `steering queued (${id.slice(0, 8)})` });
    if (tui.pendingConfirm) tui.resolveConfirm(false);
  } catch (error) {
    tui.pushBlock({ kind: "error", text: `could not save steering: ${error.message}` });
  }
}
