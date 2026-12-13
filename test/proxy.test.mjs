import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { configureProxy } from "../src/proxy.mjs";

test("one proxy setting covers both schemes and keeps local addresses direct", () => {
  let selected;
  const install = (value) => { selected = value; };
  configureProxy({}, install);
  assert.equal(selected, undefined);
  configureProxy({ ARGUS_PROXY: "http://127.0.0.1:10808/", NO_PROXY: "intranet.test" }, install);
  assert.equal(selected.HTTP_PROXY, "http://127.0.0.1:10808");
  assert.equal(selected.HTTPS_PROXY, selected.HTTP_PROXY);
  assert.match(selected.NO_PROXY, /localhost,127.0.0.1,\[::1\],intranet.test/);
  configureProxy({ ARGUS_PROXY: "http://127.0.0.1:10808", ARGUS_BASE_URL: "http://127.0.0.2:8000/v1" }, install);
  assert.ok(selected.NO_PROXY.split(",").includes("127.0.0.2"));
  configureProxy({ ARGUS_PROXY: "off" }, install);
  assert.equal(selected.NO_PROXY, "*");
  assert.throws(() => configureProxy({ ARGUS_PROXY: "http://localhost:9999" }, null), /24.14/);
  for (const url of ["socks5://private", "http://user:private@localhost:9999", "invalid", "https://proxy/path"]) {
    assert.throws(() => configureProxy({ ARGUS_PROXY: url }, install), (error) =>
      /ARGUS_PROXY/.test(error.message) && !/private/.test(error.message));
  }
});

test("dotenv proxy reaches doctor and inference without startup exports, loopback stays direct", {
  skip: !http.setGlobalProxyFromEnv && "runtime lacks dynamic proxy support",
}, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "argus-proxy-"));
  const events = [];
  function endpoint(route) {
    return (req, res) => {
      events.push([route, req.method, req.headers.host]);
      req.resume();
      if (req.method === "HEAD") return res.end();
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end('data: {"choices":[{"delta":{"content":"success"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    };
  }
  const target = http.createServer(endpoint("direct"));
  const proxy = http.createServer(endpoint("proxy"));
  const origin = http.createServer(endpoint("proxy"));
  // Accept a CONNECT in process. The fixture never opens an outbound socket.
  proxy.on("connect", (req, socket) => {
    if (req.url !== "model.invalid:80") return socket.destroy();
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    origin.emit("connection", socket);
  });
  t.after(() => {
    for (const server of [target, proxy, origin]) {
      server.closeAllConnections();
      server.close();
    }
    rmSync(cwd, { recursive: true, force: true });
  });
  for (const server of [target, proxy]) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  const env = { PATH: process.env.PATH, HOME: cwd, ARGUS_HOME: join(cwd, "state") };
  writeFileSync(join(cwd, ".env"), "ARGUS_PROXY=http://127.0.0.1:" + proxy.address().port +
    "\nARGUS_BASE_URL=http://model.invalid/v1\nARGUS_MODEL=mock\nARGUS_MAX_RETRIES=0\n");
  const cli = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const run = async (arg) => (await promisify(execFile)(process.execPath, [cli, arg], { cwd, env, timeout: 9000 })).stdout;
  assert.match(await run("doctor"), /OK ARGUS_PROXY: http:\/\/127\.0\.0\.1/);
  assert.match(await run("test"), /success/);
  env.ARGUS_BASE_URL = "http://127.0.0.1:" + target.address().port + "/v1";
  assert.match(await run("doctor"), /OK Endpoint/);
  assert.deepEqual(events.map(([route, method]) => [route, method]),
    [["proxy", "HEAD"], ["proxy", "POST"], ["direct", "HEAD"]]);
});
