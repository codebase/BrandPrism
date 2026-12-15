// Offline configuration shape only. Never open a key file or contact a provider.
import { isIP } from "node:net";
import { posix, win32 } from "node:path";

const label = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const setting = "BRANDPRISM_S3_";
const allowed = new Set([
  "BUCKET", "REGION", "PREFIX", "ENDPOINT", "PATH_STYLE",
  "ACCESS_KEY_ID_FILE", "SECRET_ACCESS_KEY_FILE", "SESSION_TOKEN_FILE",
].map(key => setting + key));
const literal = new Set(["ACCESS_KEY_ID", "SECRET_ACCESS_KEY", "SESSION_TOKEN"].map(key => setting + key));

// Check the original authority before URL parsing can erase a path, user info or a query.
function secureOrigin(value) {
  const match = /^https:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?\/?$/i.exec(value);
  if (!match || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) {
    return false;
  }
  const host = match[1].toLowerCase();
  if (host.startsWith("[")) {
    return isIP(host.slice(1, -1)) === 6;
  }
  return host.length <= 253 && host.split(".").every(part => label.test(part)) && URL.parse(value)?.hostname === host;
}

// Compare ordinary absolute file names across platforms without resolving anything on disk.
function fileIdentity(value) {
  if (!value || /\p{Cc}/u.test(value) || /[\\/](?:\.{1,2})?$/.test(value)) {
    return "";
  }
  if (posix.isAbsolute(value) && !value.startsWith("//")) {
    return posix.normalize(value);
  }
  const path = value.replaceAll("/", "\\");
  if (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+\\)/i.test(path)) {
    return "";
  }
  const parts = path.replace(/^[a-z]:/i, "").split("\\");
  if (path.startsWith("\\\\") && parts.slice(2, 4).some(part => part === "." || part === "..")) {
    return "";
  }
  if (parts.some(part => /[<>:"|?*]/.test(part) || (part !== ".." && part !== "." && /[ .]$/.test(part)))) {
    return "";
  }
  return win32.normalize(path).toLowerCase();
}

// checkS3 returns only fixed messages. Even unknown keys and malformed paths can contain secrets.
export function checkS3(env) {
  if (!env || typeof env !== "object" || Array.isArray(env)) {
    return ["Provide the BrandPrism storage environment."];
  }
  const issues = [];
  const keys = Object.keys(env).filter(name => /^BRANDPRISM_(S3|ASSET_STORAGE)/i.test(name));
  if (keys.some(name => literal.has(name))) {
    issues.push("Remove inline S3 credentials. Use only the credential file settings.");
  }
  if (keys.some(name => name !== "BRANDPRISM_ASSET_STORAGE" && !allowed.has(name) && !literal.has(name))) {
    issues.push("Remove unknown BrandPrism storage settings and check their spelling.");
  }
  if (env.BRANDPRISM_ASSET_STORAGE !== "s3") {
    issues.push("Set BRANDPRISM_ASSET_STORAGE to s3 for new managed uploads.");
  }

  const { BRANDPRISM_S3_BUCKET: bucket, BRANDPRISM_S3_REGION: region, BRANDPRISM_S3_PREFIX: prefix = "",
    BRANDPRISM_S3_PATH_STYLE: pathStyle = "", BRANDPRISM_S3_ENDPOINT: endpoint = "" } = env;
  if (typeof bucket !== "string" || bucket.length < 3 || bucket.length > 63 || isIP(bucket) ||
      !bucket.split(".").every(part => label.test(part))) {
    issues.push("Set BRANDPRISM_S3_BUCKET to a valid lowercase bucket name of 3 to 63 characters.");
  }
  if (typeof region !== "string" || !label.test(region)) {
    issues.push("Set BRANDPRISM_S3_REGION to the provider’s signing region.");
  }
  if (typeof prefix !== "string" || prefix.length > 512 ||
      (prefix && !prefix.split("/").every(part => /^[a-z0-9_-][a-z0-9._-]*$/i.test(part)))) {
    issues.push("Use a relative BRANDPRISM_S3_PREFIX up to 512 characters without empty or hidden segments.");
  }
  if (!["", "true", "false"].includes(pathStyle)) {
    issues.push("Set BRANDPRISM_S3_PATH_STYLE to true or false, or omit it.");
  }
  if (typeof endpoint !== "string" || (endpoint && !secureOrigin(endpoint))) {
    issues.push("Set BRANDPRISM_S3_ENDPOINT to an HTTPS origin only, or omit it for AWS.");
  }

  const seen = new Set();
  for (const name of ["BRANDPRISM_S3_ACCESS_KEY_ID_FILE", "BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE", "BRANDPRISM_S3_SESSION_TOKEN_FILE"]) {
    const path = env[name];
    if (name === "BRANDPRISM_S3_SESSION_TOKEN_FILE" && (path === undefined || path === "")) {
      continue;
    }
    const id = typeof path === "string" && fileIdentity(path);
    if (!id) {
      issues.push("Set " + name + " to an absolute credential file path.");
    } else if (seen.has(id)) {
      issues.push("Use a separate credential file for " + name + ".");
    } else {
      seen.add(id);
    }
  }
  return issues;
}
