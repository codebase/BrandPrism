import test from "node:test";
import assert from "node:assert/strict";
import { connection, notifications } from "../brandprism-connect.mjs";
import { agentProfile, localCallback } from "../../frontend/src/common/agent-profile.mjs";

test("the exported local profile selects the registered client and library, including a site prefix", () => {
  const client = { endpoint: "https://studio.example/one/api/v1/mcp", callback: localCallback, clientUID: "studio", scopes: "mcp brands" };
  const profile = agentProfile(client);
  assert.deepEqual(connection(profile), {
    client_id: "studio", redirect_uri: localCallback, issuer: "https://studio.example/one/",
    port: 19876, scope: "mcp brands", endpoint: client.endpoint,
  });
  for (const change of [{ client_secret: "no" }, { redirect_uri: "http://example.org/callback" }, { callback_port: 1 },
    { client_id: "" }, { scope: "mcp brands photos" }]) {
    const bad = structuredClone(profile);
    Object.assign(bad.mcp.servers.brandprism.oauth, change);
    assert.throws(() => connection(bad));
  }
  for (const url of ["http://example.org/api/v1/mcp", "https://user@example.org/api/v1/mcp", client.endpoint + "?query"]) {
    const bad = structuredClone(profile);
    bad.mcp.servers.brandprism.url = url;
    assert.throws(() => connection(bad));
  }
});

test("watch drains pages then waits and preserves its cursor even on empty results", async () => {
  let sleep = 0;
  const cursors = [];
  const client = { async call(tool, { topics, cursor }) {
    assert.equal(tool, "watch_events");
    assert.deepEqual(topics, ["asset"]);
    cursors.push(cursor);
    const i = cursors.length;
    return { next_cursor: String(i), truncated: i === 1, items: i === 2 ? [] : [{ topic: "asset", uid: i }] };
  } };
  const stream = notifications(client, ["asset"], async () => sleep++);
  assert.equal((await stream.next()).value.uid, 1);
  assert.equal((await stream.next()).value.uid, 3);
  assert.deepEqual(cursors, [undefined, "1", "2"]);
  assert.equal(sleep, 1);
  await stream.return();
  await assert.rejects(notifications(client, ["private"]).next());
  await assert.rejects(notifications({ call: () => ({ items: [] }) }, ["review"]).next());
});
