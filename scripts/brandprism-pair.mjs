// One-use owner handoff on the same computer as the library. Only the browser
// sees the authorization URL, and only the existing PKCE client handles tokens.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { authorize, connection } from "./brandprism-connect.mjs";

const maxSize = 32768;
const random = () => randomBytes(32).toString("base64url");

// publicProfile accepts only one exported server, with no secrets or client commands.
export function publicProfile(profile, endpoint) {
  const { endpoint: url, port, redirect_uri, client_id, scope } = connection(profile);
  if (url !== endpoint) {
    throw new Error("Choose a profile from this library.");
  }
  const clean = { mcp: { servers: { brandprism: {
    type: "remote", url, oauth: { client_id, scope, redirect_uri, callback_port: port },
  } } } };
  function check(value, shape) {
    if (typeof shape !== "object") {
      return;
    }
    if (Object.keys(value).length !== Object.keys(shape).length) {
      throw new Error("Unexpected profile fields.");
    }
    for (const key of Object.keys(shape)) {
      check(value[key], shape[key]);
    }
  }
  check(profile, clean);
  return clean;
}

function form(url, nonce, supplied, fresh) {
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect your agent · BrandPrism</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{background:#f5f5f7;color:#161617;font:16px/1.48 system-ui,sans-serif;margin:0;padding:clamp(12px,6vw,76px) 12px}
main{max-width:570px;margin:auto;border:1px solid #0001;background:white;padding:clamp(20px,5vw,44px);border-radius:26px;box-shadow:0 8px 40px #11223309}
header{display:flex;align-items:center;gap:9px;font-size:20px;font-weight:680;letter-spacing:-.05em}i{display:inline-block;width:4px;height:20px;border-radius:3px;margin-right:25px;background:#ff4540;box-shadow:5px 0 #ff9500,10px 0 #fc0,15px 0 #28c76a,20px 0 #17bfee,25px 0 #007aff}
h1{font-size:clamp(28px,5vw,38px);line-height:1.08;letter-spacing:-.055em;margin:26px 0 10px}
p,details,small{color:#585861}p{margin:0 0 20px}li{padding:0 0 12px 4px}ol{padding-left:1.2em}
a,summary{color:#005ec6;cursor:pointer}label{display:block;font-weight:600}input{margin:12px 0;max-width:100%}
textarea,code{display:block;border:1px solid #d6d6dc;background:#fafafa;border-radius:10px;padding:11px;width:100%;overflow-wrap:anywhere;font-size:14px}
button{cursor:pointer;display:block;background:#0066d4;color:#fff;border:0;border-radius:30px;padding:13px 24px;font:inherit;font-weight:600;width:100%;margin:18px 0 12px}
small{display:block;text-align:center}details{margin:12px 0}
</style>
<main><header><i></i>BrandPrism</header><h1>Connect your agent</h1>
<p>Your private library is running at <a target="_blank" rel="noreferrer" href="${url}">${url}</a>.</p>
${fresh ? `<details open><summary>First sign-in on this computer</summary>Run this yourself in a private terminal. Sign in as <b>admin</b> and change the password. Never paste it here or in chat.
<code>docker compose -p brandprism-local -f "$HOME/BrandPrism/compose.yaml" exec -T app cat /data/admin-password</code></details>` : `<p><a target="_blank" rel="noreferrer" href="https://brandprism.app/install#signin-title">First sign-in help</a></p>`}
<form method="post" autocomplete="off">
${supplied ? "<p>Check the agent name, brand and permissions on the next screen before allowing access.</p>" : `
<ol><li>Sign in and <a target="_blank" rel="noreferrer" href="${url}library/brand/kits">save your brand kit</a> if needed.</li>
<li>In <a target="_blank" rel="noreferrer" href="${url}library/settings/agents">Settings → Agents</a>, select your existing agent or add one for your brand. Choose <b>Use local callback</b> and only the permissions it needs. For brand colors alone, leave optional permissions off.</li>
<li>For a new agent, choose <b>Register Agent</b>. Then use <b>Download JSON</b> or <b>Copy OpenCode config</b>. Return here with that profile.</li></ol>
<label for="profile">Connection profile</label>
<input type="file" accept=".json,application/json" aria-label="Load connection profile">
<textarea rows="3" id="profile" name="profile" spellcheck="false" required maxlength="16384" placeholder="Or paste your BrandPrism profile here"></textarea>
<script nonce="${nonce}">document.querySelector('input').onchange=async e=>{
 const file=e.target.files[0], field=document.getElementById('profile')
 field.value=''
 if(file && file.size<=16384) field.value=await file.text()
 if(!field.value) field.reportValidity()
}</script>`}
<button type="submit">Review permissions →</button><small>Submit within 10 minutes, then approve within 3 minutes. Revoke access in Settings at any time.</small></form></main></html>`;
}

// pair waits for one local browser POST, then redirects it into the library's
// existing approval screen. The agent receives only the ephemeral handoff link.
export async function pair({ url, profile, fresh = false, announce, timeout = 600000, consent = authorize, signal }) {
  signal?.throwIfAborted();
  const base = new URL(url);
  if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/$/.test(base.href)) {
    throw new Error("Use a loopback library.");
  }
  const endpoint = base.href + "api/v1/mcp";
  const supplied = profile === undefined ? undefined : publicProfile(profile, endpoint);
  const path = "/connect/" + random();
  let origin, busy = false;
  return new Promise((resolve, reject) => {
    const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
      const nonce = random();
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "same-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'self' ${base.origin}`);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      if (req.url !== path || "http://" + req.headers.host !== origin) {
        return res.writeHead(404).end();
      }
      if (busy) {
        return res.writeHead(409).end("Connection already in progress.");
      }
      if (req.method === "GET") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.end(form(base.href, nonce, supplied, fresh));
      }
      if (req.method !== "POST" || req.headers.origin !== origin ||
          req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
        return res.writeHead(403).end("Use the local connection form.");
      }
      let clean;
      try {
        const chunks = [];
        let size = 0;
        for await (const bytes of req) {
          if ((size += bytes.length) > maxSize) {
            return res.writeHead(413).end();
          }
          chunks.push(bytes);
        }
        const fields = new URLSearchParams(Buffer.concat(chunks).toString());
        if (supplied ? fields.size !== 0 : fields.size !== 1) {
          throw new Error();
        }
        clean = supplied || publicProfile(JSON.parse(fields.get("profile")), endpoint);
      } catch {
        return res.writeHead(400).end("Go back and choose only the exported local profile for this library.");
      }
      if (busy || !server.listening) {
        return res.writeHead(409).end();
      }
      busy = true;
      clearTimeout(timer);
      try {
        const client = await consent(clean, link => {
          if (new URL(link).origin !== base.origin) {
            throw new Error();
          }
          res.writeHead(303, { Location: link }).end();
          stop();
        }, 180000, signal);
        stop();
        resolve({ client, profile: clean });
      } catch {
        if (!res.headersSent) {
          res.writeHead(400).end("Could not start approval. Check the callback port and reconnect.");
        }
        fail();
      }
    });
    const timer = setTimeout(fail, timeout);
    signal?.addEventListener("abort", fail, { once: true });
    function stop() {
      signal?.removeEventListener("abort", fail);
      clearTimeout(timer);
      if (server.listening) {
        server.close();
      }
    }
    function fail() {
      stop();
      reject(new Error("Connection was declined, failed or expired. Check the callback port and try again."));
    }
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      origin = "http://127.0.0.1:" + server.address().port;
      Promise.resolve().then(() => announce(origin + path)).catch(fail);
    });
  });
}
