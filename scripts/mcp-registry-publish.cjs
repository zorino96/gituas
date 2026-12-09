// Usage: node scripts/mcp-registry-publish.cjs docs/mcp/server.json  (bump "version" first)
// Sign in to the official MCP Registry with the gituas.com HTTP proof, using the
// registry's own clock (the PC clock is ~30 s fast), then publish server.json.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const R = "https://registry.modelcontextprotocol.io";
const keyPem = fs.readFileSync(os.homedir() + "/.gituas-secrets/mcp-registry-key.pem");
const key = crypto.createPrivateKey(keyPem);
const server = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));

(async () => {
  const head = await fetch(R + "/v0/health", { method: "GET" });
  const ts = new Date(head.headers.get("date")).toISOString().replace(/\.\d{3}Z$/, "Z");
  const sig = crypto.sign(null, Buffer.from(ts), key).toString("hex");
  const a = await fetch(R + "/v0/auth/http", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain: "gituas.com", timestamp: ts, signed_timestamp: sig }),
  });
  const at = await a.text();
  if (!a.ok) { console.log("AUTH", a.status, at); return; }
  const token = JSON.parse(at).registry_token;
  console.log("AUTH ok");
  const p = await fetch(R + "/v0/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(server),
  });
  console.log("PUBLISH", p.status, (await p.text()).slice(0, 600));
})();
