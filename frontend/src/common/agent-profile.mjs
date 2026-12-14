// This allowlist is the entire export. Never serialize the agent record or the owner session.
export const localCallback = "http://127.0.0.1:19876/callback";

export function agentProfile(item) {
  if (!item || item.disabled || typeof item.clientUID !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(item.clientUID || "")) return null;
  try {
    const url = new URL(item.endpoint);
    const callback = new URL(item.callback);
    for (const address of [url, callback]) {
      if (address.username || address.password || address.search || address.hash) return null;
      if (address.protocol !== "https:" &&
          !(address.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(address.hostname))) return null;
    }
    if (/[?#]/.test(item.callback + item.endpoint) || !url.pathname.endsWith("/api/v1/mcp") || item.endpoint !== url.href || item.callback !== callback.href) return null;
    const scopes = item.scopes.split(" ").sort().join(" ");
    if (scopes !== (item.assets ? "assets brands mcp" : "brands mcp")) return null;
    const oauth = { client_id: item.clientUID, scope: item.scopes, redirect_uri: item.callback };
    if (callback.protocol === "http:" && callback.hostname === "127.0.0.1" && Number(callback.port) >= 1024 && callback.pathname === "/callback") {
      oauth.callback_port = Number(callback.port);
      return { mcp: { servers: { brandprism: { type: "remote", url: item.endpoint, oauth } } } };
    }
    return { transport: "streamable-http", url: item.endpoint, oauth: { ...oauth, code_challenge_method: "S256" } };
  } catch {
    return null;
  }
}
