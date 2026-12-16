// Run the opt-in test binary in each disposable S3 server's network namespace.
// No host ports, live credentials, workspace volumes or existing endpoints.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const providers = {
  rustfs: {
    image: "docker.io/rustfs/rustfs@sha256:69bd3c4d8d79b74723bfd68c9fbd9085155d4d4b44a5a136d87502f3075cc68c", // 1.0.7
    binary: "/usr/bin/rustfs",
    args: ["/data"],
    credentials: ["RUSTFS_ACCESS_KEY", "RUSTFS_SECRET_KEY"],
    env: { RUSTFS_ADDRESS: "127.0.0.1:9000", RUSTFS_CONSOLE_ENABLE: "false", RUSTFS_OBS_LOG_DIRECTORY: "/tmp" },
  },
  seaweedfs: {
    image: "docker.io/chrislusf/seaweedfs@sha256:f26673b1a6c7545d8b68f70513ebe07b71d2c5d1173357039e5b679bcb5ea168", // 4.58
    binary: "/usr/bin/weed",
    args: ["mini", "-dir=/data", "-ip=127.0.0.1", "-ip.bind=127.0.0.1", "-admin.ui=false"],
    credentials: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
    env: {},
  },
};

if (process.argv.length !== 3 || process.argv[2] !== "--run") {
  console.log("Run node scripts/test/brandprism-s3.mjs --run to test both disposable S3 servers.");
  process.exit(0);
}

// Avoid including container logs, environment variables or raw requests in errors.
function command(program, args, env = {}, timeout = 120000) {
  const result = spawnSync(program, args, { env: { ...process.env, ...env }, encoding: "utf8", timeout });
  if (result.error || result.status !== 0) {
    if (program === "go" || args[0] === "exec") process.stderr.write(result.stdout + result.stderr);
    throw new Error(program + " " + args[0] + " failed. Check your local tools and Docker engine.");
  }
  return result.stdout.trim();
}

const docker = args => command("docker", args);
const local = /^(?:unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i;
if ((process.env.DOCKER_HOST && !local.test(process.env.DOCKER_HOST)) ||
    !local.test(docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]))) {
  throw new Error("Use a local Docker context.");
}
const platform = docker(["version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"]);
if (!/^linux\/(amd64|arm64)$/.test(platform)) throw new Error("Use a Linux AMD64 or ARM64 Docker engine.");

// Docker receives only the newly generated keys named below. Other process
// environment variables stay on the host, including any user bucket settings.
function exercise(provider, spec, testBinary) {
  const [access, secret] = spec.credentials;
  const env = {
    [access]: randomBytes(10).toString("hex"),
    [secret]: randomBytes(20).toString("hex"),
    BP_S3_FIXTURE: provider, ...spec.env,
  };
  const name = "brandprism-check-" + provider + "-" + randomBytes(10).toString("hex");
  const id = command("docker", [
    "create", "--name", name, "--network", "none", "--read-only", "--user", "10001:10001",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "256", "--memory", "1g",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777",
    "--tmpfs", "/data:rw,noexec,nosuid,nodev,size=512m,uid=10001,gid=10001,mode=0700",
    "--mount", "type=bind,src=" + testBinary + ",dst=/usr/local/bin/bp-check,readonly",
    "--env", "HOME=/tmp", ...Object.keys(env).flatMap(key => ["--env", key]),
    "--entrypoint", spec.binary, spec.image, ...spec.args,
  ], env);
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Error("Check the temporary container " + name);
  try {
    docker(["start", id]);
    console.log(docker(["exec", id, "/usr/local/bin/bp-check", "-test.run=^TestS3Provider$", "-test.timeout=90s", "-test.v"]));
  } finally {
    docker(["rm", "--force", "--volumes", id]);
  }
}

const work = mkdtempSync(join(tmpdir(), "brandprism-s3-"));
try {
  const binary = join(work, "bp-check");
  command("go", ["test", "-mod=readonly", "-c", "-o", binary, "-tags=brandprism_s3check",
    "scripts/test/brandprism-s3_test.go"], { CGO_ENABLED: "0", GOOS: "linux", GOARCH: platform.split("/")[1] }, 300000);
  chmodSync(binary, 0o555);
  for (const [provider, spec] of Object.entries(providers)) {
    console.log("Testing " + spec.image);
    try {
      exercise(provider, spec, binary);
    } catch (error) {
      console.error(provider, error.message);
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
