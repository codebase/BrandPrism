import assert from "node:assert/strict";
import { test } from "node:test";
import { checkS3 } from "../brandprism-storage-check.mjs";

const storage = Object.freeze({
  BRANDPRISM_ASSET_STORAGE: "s3",
  BRANDPRISM_S3_BUCKET: "studio.assets-1",
  BRANDPRISM_S3_REGION: "us-east-1",
  BRANDPRISM_S3_ACCESS_KEY_ID_FILE: "/run/secrets/access",
  BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "/run/secrets/key",
});

function reject(name, values) {
  for (const value of values) {
    const issues = checkS3({ ...storage, [name]: value });
    assert.ok(issues.some(issue => issue.includes(name)), name);
  }
}

test("offline checks accept the default AWS shape and HTTPS provider origins without touching external inputs", () => {
  assert.deepEqual(checkS3(storage), []);
  const env = {
    ...storage,
    BRANDPRISM_S3_REGION: "auto",
    BRANDPRISM_S3_PREFIX: "Campaigns/Studio_1/2026.12",
    BRANDPRISM_S3_PATH_STYLE: "true",
    BRANDPRISM_S3_SESSION_TOKEN_FILE: "/not a real directory/token",
    get AWS_PROFILE() {
      throw new Error("unrelated AWS profile read");
    },
    get AWS_SECRET_ACCESS_KEY() {
      throw new Error("unrelated AWS credential read");
    },
  };
  for (const endpoint of ["", "https://private", "https://storage.example.org:9000/", "https://[::1]:8443", "https://192.0.2.1"]) {
    env.BRANDPRISM_S3_ENDPOINT = endpoint;
    assert.deepEqual(checkS3(env), []);
  }
  env.BRANDPRISM_S3_PREFIX = "";
  env.BRANDPRISM_S3_PATH_STYLE = "false";
  env.BRANDPRISM_S3_SESSION_TOKEN_FILE = "";
  assert.deepEqual(checkS3(env), []);
});

test("missing or mistyped settings fail explicitly and accumulate all required fixes", () => {
  assert.equal(checkS3({}).length, 5);
  assert.ok(checkS3(null).length);
  reject("BRANDPRISM_ASSET_STORAGE", ["S3", "local", "", undefined]);
  reject("BRANDPRISM_S3_REGION", ["", "US-EAST", "-start", "end-", "us.east", "a".repeat(64), null]);
  reject("BRANDPRISM_S3_BUCKET", ["aa", "a".repeat(64), "192.0.2.1", "bad..bucket", "Upper", "bad_", "a-.b", "/assets", 123]);
  reject("BRANDPRISM_S3_PREFIX", ["/root", "root/", "a//b", ".", "../b", "a/.b", "a%2fb", "a b", "a".repeat(513), false]);
  reject("BRANDPRISM_S3_PATH_STYLE", [true, 1, "False", "yes", null]);
  assert.deepEqual(checkS3({ ...storage, BRANDPRISM_S3_BUCKET: "a".repeat(63), BRANDPRISM_S3_PREFIX: "b".repeat(512) }), []);
});

test("provider origins reject embedded credentials, URL normalization tricks and invalid ports", () => {
  reject("BRANDPRISM_S3_ENDPOINT", [
    "http://storage.example.org", "http://127.0.0.1", "https://", "https://user:password@storage.example.org",
    "https://@bucket", "https://storage.example.org:", "https://storage.example.org:0", "https://[::1]:65536",
    "https://[abc]", "https://storage.example.org/path", "https://storage.example.org/..", "https://storage.example.org//",
    "https://storage.example.org?", "https://storage.example.org#fragment", "https://storage.example.org/%2e",
    "https://storage.example.org\\@other.example", "https://bad..host", "https://127.1", null,
  ]);
});

test("all credentials need distinct absolute file paths on POSIX and Windows", () => {
  const drive = { ...storage, BRANDPRISM_S3_ACCESS_KEY_ID_FILE: "C:\\Keys\\access",
    BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "C:/Keys/secret", BRANDPRISM_S3_SESSION_TOKEN_FILE: "\\\\server\\share\\session" };
  assert.deepEqual(checkS3(drive), []);
  assert.ok(checkS3({ ...drive, BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "c:/keys/./ACCESS" }).length);
  assert.ok(checkS3({ ...drive, BRANDPRISM_S3_ACCESS_KEY_ID_FILE: "//SERVER/share/session" }).length);
  reject("BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE", ["/run/secrets/./access", "/run/secrets/temp/../access", "/run//secrets/access"]);
  reject("BRANDPRISM_S3_SESSION_TOKEN_FILE", ["/run/secrets/key", "/run/secrets/access", "localhost", null]);
  reject("BRANDPRISM_S3_ACCESS_KEY_ID_FILE", [
    undefined, "", "/", "/run/secrets/", "/run/secrets/.", "secret", "./a", "~/keys", "file:///secret", "/run/secrets/k\0",
    "C:relative", "\\rooted", "C:\\", "C:\\keys\\.", "\\\\host\\share", "\\\\.\\Device\\name", "C:\\one:key",
  ]);
});

test("diagnostics never disclose values, unknown field names or credential paths", () => {
  const bad = marker => checkS3({
    ...storage,
    BRANDPRISM_S3_ACCESS_KEY_ID: marker, BRANDPRISM_S3_SECRET_ACCESS_KEY: marker, BRANDPRISM_S3_SESSION_TOKEN: marker,
    ["BRANDPRISM_S3_TYPO_" + marker]: marker, BRANDPRISM_S3_ACCESS_KEY_ID_FILE: marker,
    BRANDPRISM_S3_ENDPOINT: "https://name:" + marker + "@example.org",
    BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "/" + marker, BRANDPRISM_S3_SESSION_TOKEN_FILE: "/" + marker,
  });
  const issues = bad("private-marker");
  assert.deepEqual(issues, bad("second-value"));
  assert.doesNotMatch(JSON.stringify(issues), /private-marker/);
  assert.ok(issues.some(issue => issue.includes("inline")));
  assert.ok(issues.some(issue => issue.includes("unknown")));
  for (const key of ["BRANDPRISM_S3_ACCESS_KEY_ID", "BRANDPRISM_S3_SECRET_ACCESS_KEY", "BRANDPRISM_S3_SESSION_TOKEN",
    "BRANDPRISM_S3_ACESS_KEY_ID_FILE", "BRANDPRISM_S3_INSECURE", "BRANDPRISM_ASSET_STORAGEE"]) {
    assert.ok(checkS3({ ...storage, [key]: "unapproved" }).length);
  }
});
