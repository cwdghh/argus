/** Semantic ink colors. The terminal keeps its own background. */
export const lightTheme = {
  highlight: "#dff3ec",
  text: "#172d36", dim: "#536771", rail: "#b9cbd0", think: "#596e79",
  accent: "#007769", heading: "#075d58", user: "#31549a", tool: "#266098",
  good: "#137449", bad: "#b33448", code: "#935316", warning: "#925311",
};

export const darkTheme = {
  highlight: "#193e3c",
  text: "#e2edf0", dim: "#9aaeb8", rail: "#415965", think: "#92a8b8",
  accent: "#65e4ca", heading: "#8debd8", user: "#a6c7ff", tool: "#8ab6ed",
  good: "#88dca8", bad: "#ff8e90", code: "#f6c888", warning: "#f7bd72",
};

// Keep the terminal's native foreground for an unknown background. Standard
// ANSI colors follow the user's terminal palette even in a limited emulator.
const terminalTheme = {
  highlight: null,
  text: 39, dim: 39, rail: 90, think: 39,
  accent: 36, heading: 36, user: 34, tool: 34,
  good: 32, bad: 31, code: 33, warning: 33,
};

export const theme = { ...lightTheme };
export let themeRevision = 0;
export let monochrome = false;

export function setTheme(name) {
  const palette = name === "light" ? lightTheme : name === "dark" ? darkTheme : terminalTheme;
  monochrome = name === "mono";
  Object.assign(theme, palette);
  themeRevision++;
}

/** Use a reported RGB background first, then the terminal's color index. */
export function detectedTheme(light, colorFgbg) {
  if (light != null) return light ? "light" : "dark";
  const index = colorFgbg?.split(";").at(-1);
  if (["7", "15"].includes(index)) return "light";
  if (["0", "8"].includes(index)) return "dark";
  return "terminal";
}

export function themePreference(env) {
  if (env.NO_COLOR) return "mono";
  return ["dark", "light", "mono"].includes(env.ARGUS_THEME) ? env.ARGUS_THEME : "auto";
}
