// Disposable test libraries only. Exercise the exported config and a separate
// OAuth client over HTTP, never the owner's actual installation.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { agentProfile, localCallback } from "../../frontend/src/common/agent-profile.mjs";
import { authorize } from "../brandprism-connect.mjs";
import { status } from "../brandprism-local.mjs";

export async function smoke(url, password, entry) {
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url));
  const health = await status({ url });
  assert.equal(health.capabilities?.guidedAgents, 1);
  assert.equal(health.capabilities?.assetReview, 1);
  const headers = { Origin: new URL(url).origin, "Content-Type": "application/json" };
  async function post(route, data) {
    const response = await fetch(url + "api/v1/" + route, {
      headers, method: "POST", redirect: "error", body: JSON.stringify(data), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(route + " returned " + response.status);
    return response.json();
  }
  const session = await post("session", { username: "admin", password });
  assert.ok(session.access_token);
  headers.Authorization = "Bearer " + session.access_token;
  const kit = await post("brands", { Name: "Studio", PrimaryColor: "#1ab7ff" });
  await post("brands", { Name: "Other Studio" });
  const registration = await post("agents", {
    name: "Release test", brandUID: kit.UID, callback: localCallback, assets: true,
    submit: true, download: true, version: true, briefs: true,
  });
  const profile = agentProfile(registration);
  assert.ok(profile?.mcp);
  assert.equal(registration.endpoint, url + "api/v1/mcp");
  assert.equal(registration.callback, localCallback);
  console.log("Verified registration and exported profile.");
  const approve = async link => {
    // This simulated owner approves only the test registration on this blank fixture.
    const redirect = await fetch(link, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    const consent = new URL(redirect.headers.get("location"), url);
    assert.equal(consent.origin, headers.Origin);
    const request = consent.searchParams.get("request");
    assert.ok(request);
    const info = await post("oauth/consent", { request });
    assert.equal(info.agent.brandUID, kit.UID);
    const result = await post("oauth/consent/approve", { request, scopes: ["mcp", "brands", "assets"] });
    assert.ok(result.redirectUri.startsWith(localCallback + "?"));
    const callback = await fetch(result.redirectUri, { redirect: "error" });
    assert.equal(callback.status, 200);
  };
  const client = await authorize(profile, approve, 20000);
  const tools = await client.tools();
  for (const name of ["watch_events", "get_brand_kit", "get_campaign_brief", "preview_asset", "upload_asset", "create_asset_version"]) {
    assert.ok(tools.includes(name), name + " missing");
  }
  assert.ok(!tools.includes("search_media"));
  const brands = await client.call("list_brands");
  assert.deepEqual(brands.items.map(b => b.uid), [kit.UID]);
  const saved = await client.call("get_brand_kit", { brand_uid: kit.UID });
  assert.equal(saved.primary_color, "#1AB7FF");
  const page = await client.call("watch_events", { topics: ["asset", "review"] });
  assert.ok(page.next_cursor);
  const file = fileURLToPath(new URL("../../assets/static/icons/logo.svg", import.meta.url));
  const receipt = await client.submit(file, { title: "First proof", expected_kit_revision: saved.revision });
  assert.equal(receipt.approval_state, "in_review");
  const review = await client.submissionStatus(receipt);
  assert.equal(review.approval_state, "in_review");
  await client.close();
  if (entry) {
    const { smokeCLI } = await import("./brandprism-agent-cli-smoke.mjs");
    await smokeCLI(entry, { profile, url, kit, approve, file });
  }
  console.log("Verified consent, PKCE, scoped kit, events and a draft awaiting human review.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.GITHUB_REPOSITORY, "codebase/BrandPrism");
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  assert.ok(/^[a-f0-9]{48}\n$/.test(input));
  await smoke("http://127.0.0.1:2342/", input.trim(), process.argv[2]);
}
