/** Configure Node's HTTP and fetch clients once, after dotenv and before network I/O. */
import http from "node:http";
import { isIPv4 } from "node:net";

export function configureProxy(env = process.env, install = http.setGlobalProxyFromEnv) {
  const value = env.ARGUS_PROXY?.trim();
  if (!value) return;
  if (typeof install !== "function") {
    throw new Error("ARGUS_PROXY needs Node with http.setGlobalProxyFromEnv (Node 24.14+ recommended). " +
      "Upgrade Node or unset ARGUS_PROXY and configure your existing proxy before launch.");
  }
  if (value.toLowerCase() === "off") {
    install({ NO_PROXY: "*" });
    return "off";
  }
  let proxy;
  try { proxy = new URL(value); } catch { /* Never include the supplied value in errors. */ }
  if (!proxy || !["http:", "https:"].includes(proxy.protocol) || proxy.username || proxy.password ||
      proxy.pathname !== "/" || proxy.search || proxy.hash) {
    throw new Error("ARGUS_PROXY expects an HTTP(S) proxy origin without credentials, e.g. http://127.0.0.1:10808");
  }
  // The fetch dispatcher does not consistently interpret IP ranges in
  // NO_PROXY. Add the configured loopback literal itself after URL parsing.
  const local = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const base = env.ARGUS_BASE_URL;
  if (base && URL.canParse(base)) {
    const host = new URL(base).hostname;
    if ((isIPv4(host) && host.startsWith("127.")) || host === "localhost.") local.add(host);
  }
  const bypass = [...local, env.no_proxy ?? env.NO_PROXY].filter(Boolean).join(",");
  install({ HTTP_PROXY: proxy.origin, HTTPS_PROXY: proxy.origin, NO_PROXY: bypass });
  return proxy.origin + " (loopback and NO_PROXY bypass)";
}
