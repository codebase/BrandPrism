// Only invoke against an offline, disposable clone. A historical database can
// contain credentials, sessions and grants that were revoked after its backup.
const isolated = ["run", "--rm", "--pull", "never", "--network", "none", "--read-only", "--cap-drop", "ALL",
  "--security-opt", "no-new-privileges", "--user", "10001:10001", "--workdir", "/data",
  "--env", "HOME=/tmp", "--env", "XDG_CACHE_HOME=/tmp/.cache"];

export const copyData = `set -eu
test -s /before/admin-password
test -s /before/storage/index.db
entries=$(ls -Aq /data)
test -z "$entries"
cp -a /before/. /data/
diff -qr --no-dereference /before /data
test "$(stat -c '%a:%u:%g' /before/admin-password)" = "$(stat -c '%a:%u:%g' /data/admin-password)"`;

function checkTarget(docker, volume, id) {
  if (!/^brandprism-[a-z0-9_-]+[a-f0-9]{24}$/.test(volume) || !/^sha256:[a-f0-9]{64}$/.test(id)) {
    throw new Error("Recovery needs a fresh managed volume and a verified image ID.");
  }
  if (docker("ps", "-q", "--filter", "volume=" + volume)) throw new Error("Recovery volume is in use.");
}

// Caller must have verified local ownership and the image ID. Pin by ID for
// the offline operations so a tag change cannot select another binary.
export function copyWorkspace(docker, source, destination, id) {
  checkTarget(docker, destination, id);
  if (source === destination || !/^brandprism-[a-z0-9_-]+$/.test(source) || docker("ps", "-q", "--filter", "volume=" + source)) {
    throw new Error("The snapshot source must be a distinct offline volume.");
  }
  docker(...isolated, "--mount", "type=volume,source=" + source + ",target=/before,readonly",
    "--mount", "type=volume,source=" + destination + ",target=/data", "--entrypoint", "/bin/sh", id, "-c", copyData);
}

export function resetRecoveredAccess(docker, volume, imageID) {
  checkTarget(docker, volume, imageID);
  const output = docker(...isolated, "--mount", "type=volume,source=" + volume + ",target=/data",
    "--env", "PHOTOPRISM_ADMIN_USER=admin", "--env", "PHOTOPRISM_ADMIN_PASSWORD_FILE=/data/admin-password",
    "--env", "PHOTOPRISM_AUTH_MODE=password", "--env", "PHOTOPRISM_PUBLIC=false",
    "--env", "PHOTOPRISM_DATABASE_DRIVER=sqlite", "--env", "PHOTOPRISM_STORAGE_PATH=/data/storage",
    "--env", "PHOTOPRISM_CONFIG_PATH=/data/storage/config", "--entrypoint", "/opt/brandprism/bin/photoprism",
    imageID, "auth", "recover-workspace", "--confirm");
  if (!output.split(/\r?\n/).includes("Workspace access reset.")) {
    throw new Error("Access reset was not confirmed. Do not serve this copy. Use an image with workspace recovery support.");
  }
}
