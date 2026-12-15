// Browser consent for a registered public client. The owner password, the code
// verifier and the resulting tokens never enter a config file or an MCP message.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { connectBrandPrism } from "./brandprism-mcp.mjs";

export function connection(profile) {
  const server = profile?.mcp?.servers?.brandprism;
  const oauth = server?.oauth;
  const port = oauth?.callback_port;
  if (server?.type !== "remote" || typeof server.url !== "string" ||
      !Number.isInteger(port) || port < 1024 || port > 65535 ||
      oauth.redirect_uri !== "http://127.0.0.1:" + port + "/callback" ||
      typeof oauth.client_id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(oauth.client_id) ||
      typeof oauth.scope !== "string" || !["brands mcp", "assets brands mcp"].includes(oauth.scope.split(" ").sort().join(" ")) ||
      Object.hasOwn(oauth, "client_secret")) throw new Error("Use an exported local profile.");
  const url = new URL(server.url);
  if (url.href !== server.url || url.username || url.password || url.hash || url.search ||
      !url.pathname.endsWith("/api/v1/mcp") || /[?#]/.test(server.url) ||
      !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("Use a trusted library endpoint.");
  }
  return {
    endpoint: url.href, issuer: new URL("../../", url).href, port,
    redirect_uri: oauth.redirect_uri, client_id: oauth.client_id, scope: oauth.scope,
  };
}

const random = () => randomBytes(32).toString("base64url");

// Only a matching state, issuer and exact loopback listener can finish the request.
export async function authorize(profile, showURL, timeout = 180000, signal) {
  signal?.throwIfAborted();
  const { endpoint, issuer, port, redirect_uri, client_id, scope } = connection(profile);
  const verifier = random(), state = random();
  const url = new URL("oauth/authorize", endpoint);
  url.search = new URLSearchParams({
    client_id, scope, redirect_uri, resource: endpoint, response_type: "code", state,
    code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const code = await new Promise((resolve, reject) => {
    const fail = () => finish();
    const listener = createServer((req, res) => {
      // A browser may reconnect immediately on this same callback port.
      // Never reuse a previous sign-in's socket and stale PKCE state.
      res.setHeader("Connection", "close");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      const params = new URLSearchParams(req.url.slice("/callback?".length));
      if (req.method !== "GET" || req.headers.host !== "127.0.0.1:" + port ||
          !req.url.startsWith("/callback?") || params.get("state") !== state || params.get("iss") !== issuer ||
          ["state", "iss", "code"].some(k => params.getAll(k).length > 1)) {
        res.writeHead(400).end("Invalid callback.");
        return;
      }
      const value = !params.has("error") && params.get("code");
      res.end(value ? "Return to the terminal to check the connection." : "Access was not granted.");
      finish(value);
    });
    const timer = setTimeout(fail, timeout);
    function finish(value) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", fail);
      listener.close();
      listener.closeIdleConnections();
      if (value) resolve(value);
      else reject(new Error("Authorization failed or timed out."));
    }
    signal?.addEventListener("abort", fail, { once: true });
    listener.once("error", fail);
    listener.listen(port, "127.0.0.1", () => Promise.resolve().then(() => showURL(url.href)).catch(fail));
  });
  const response = await fetch(new URL("oauth/token", endpoint), {
    method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri,
      code_verifier: verifier, resource: endpoint }),
  });
  if (!response.ok) throw new Error("Token exchange failed.");
  const token = await response.json();
  if (!token.access_token || token.token_type?.toLowerCase() !== "bearer") throw new Error("Invalid token.");
  return connectBrandPrism(endpoint, token.access_token);
}

// Keep one cursor per consent and topic list. Do not execute or interpolate event data.
export async function* notifications(client, topics, pause = () => delay(30000)) {
  if (!topics.length || topics.some(t => !["brief", "review", "asset", "rights"].includes(t))) throw new Error("Invalid topics.");
  let cursor;
  for (;;) {
    const page = await client.call("watch_events", { topics, cursor });
    if (!Array.isArray(page?.items) || !page.next_cursor || typeof page.next_cursor !== "string" ||
        (page.truncated && page.next_cursor === cursor)) throw new Error("Invalid events page.");
    cursor = page.next_cursor;
    for (const event of page.items) yield event;
    if (!page.truncated) await pause();
  }
}

if (import.meta.main) {
  const [path, watch, ...rest] = process.argv.slice(2);
  if (!path || rest.length || (watch && !/^--watch=(?:brief|review|asset|rights)(?:,(?:brief|review|asset|rights))*$/.test(watch))) {
    console.error("Usage: node scripts/brandprism-connect.mjs brandprism.json [--watch=brief,review,asset,rights]");
    process.exitCode = 2;
  } else {
    try {
      const profile = JSON.parse(await readFile(path, "utf8"));
      const client = await authorize(profile, link => console.error("Review the address and open this private consent link locally.\n" + link));
      const tools = await client.tools();
      if (!tools.includes("get_brand_kit")) throw new Error("Missing kit access.");
      console.log(JSON.stringify({ connected: true, tools }));
      if (watch) {
        for await (const event of notifications(client, watch.slice(8).split(","))) console.log(JSON.stringify(event));
      }
    } catch {
      console.error("Connection stopped. Check the local callback port, profile, consent and permissions. Reconnect if authorization expired.");
      process.exitCode = 1;
    }
  }
}
