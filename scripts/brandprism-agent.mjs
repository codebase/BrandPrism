#!/usr/bin/env node
import { execFile } from "node:child_process";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { connection } from "./brandprism-connect.mjs";
import { importSource, ImportError } from "./brandprism-import.mjs";
import { discover } from "./brandprism-discover.mjs";
import { checkS3 } from "./brandprism-storage-check.mjs";
import { pair, publicProfile } from "./brandprism-pair.mjs";
import { frames, serveStdio } from "./brandprism-stdio.mjs";
import { manage } from "./brandprism.mjs";

const help = `BrandPrism · local agent tools · Node 24.15+
node scripts/brandprism-agent.mjs <command> [options]

discover [--url URL]                     Check for a private local library
storage [local|s3]                       Compare destinations or plan one offline
storage s3 --check                       Validate setting formats without reading keys
setup [--install] [--url URL] [--storage local|s3]   Verify without connecting
start [--install] [--url URL] [--open]  Connect with browser approval and verify one kit
      [--storage local|s3] [--profile FILE | --save-profile NEW_FILE] [--colors] [--session]
import --source FOLDER_OR_ZIP [--folder PATH] [--flat] [--as-archive]
       [--campaign UID] [--brief-revision N]       Preview locally without connecting
       [--submit --plan HASH --journal DIR] [--resume] [--limit N] [--profile FILE] [--open]
config --profile FILE [--format json|vscode|codex]   Print a local MCP configuration
stdio --profile FILE [--open]            Serve live authorized MCP tools on stdio

Use --install only for an authorized new library. Never replaces a detected app.
On setup/start, --storage local|s3 expresses a preference. The quick installer
uses local disk. An S3 request stops for owner setup before installation or login.
--open opens the temporary owner page on this computer. Profiles contain no tokens.
--colors returns the kit palette. --session keeps the connection open for JSON lines.
Send {"op":"tools"}, {"name":"list_brands","arguments":{}} or {"op":"close"}.
See https://brandprism.app/AGENTS.md for the workflow and transfer helpers.`;

const json = value => console.log(JSON.stringify(value));
const diagnostic = value => console.error(JSON.stringify(value));
const optionNames = {
  discover: ["url"], storage: ["check"], setup: ["url", "install", "storage"],
  start: ["url", "install", "storage", "open", "profile", "save-profile", "colors", "session"],
  import: ["source", "folder", "flat", "as-archive", "campaign", "brief-revision", "submit", "plan", "journal",
    "resume", "limit", "profile", "url", "open", "save-profile"],
  config: ["profile", "format"], stdio: ["profile", "open"],
};

// argumentsFor rejects typos and conflicting targets before any side effects.
function argumentsFor(args) {
  const [command, ...rest] = args;
  if (!Object.hasOwn(optionNames, command)) {
    throw new Error();
  }
  const backend = command === "storage" && rest.length && !rest[0].startsWith("-") ? rest.shift() : undefined;
  const options = Object.fromEntries(optionNames[command].map(k => [k, {
    type: ["check", "install", "open", "colors", "session", "flat", "as-archive", "submit", "resume"].includes(k) ? "boolean" : "string",
  }]));
  const { values, tokens } = parseArgs({ args: rest, options, tokens: true });
  if (tokens.length !== Object.keys(values).length ||
      Object.values(values).some(v => typeof v === "string" && (!v.trim() || v.startsWith("-"))) ||
      (backend !== undefined && !["local", "s3"].includes(backend)) ||
      (values.check && backend !== "s3") ||
      (values.storage !== undefined && !["local", "s3"].includes(values.storage)) ||
      (values.install && (values.url || values.profile)) || (values.profile && values["save-profile"]) ||
      (["config", "stdio"].includes(command) && !values.profile) ||
      (command === "import" && (!values.source || (values.submit && (!values.journal || !values.plan)) ||
        (!values.submit && (values.open || values.profile || values.url || values["save-profile"])))) ||
      (values.format && !["json", "vscode", "codex"].includes(values.format))) {
    throw new Error();
  }
  return { command, backend, ...values };
}

const storageGuide = "https://github.com/codebase/BrandPrism/blob/main/scripts/AGENTS.md#choose-storage";
const localSummary = "Keep managed files on this computer in the private Docker volume. Allow space for previous versions and backups.";
const s3Summary = "A supporting build can write new managed files and versions to a private S3-compatible bucket. The database, indexed originals and working files stay local.";
const s3Setup = "The quick installer uses local disk. For S3, use a build and launcher that explicitly support it. Keep the current library unchanged.";

// storagePlan is offline, including when invoked without Docker or an installed app.
// A syntactically valid environment says nothing about the running server or bucket.
function storagePlan(backend, check) {
  const common = { guide: storageGuide, applied: false };
  if (!backend) {
    return { ...common, ok: true, state: "storage_options", recommended: "local",
      choices: { local: localSummary, s3: s3Summary },
      next: "Preserve an existing library. For a new one, ask where managed files should go, then run storage local or storage s3." };
  }
  if (backend === "local") {
    return { ...common, ok: true, state: "storage_plan", backend, quick_install: true, summary: localSummary,
      next: "Run discover first. For an authorized new local library use setup --install --storage local. Keep separate backups." };
  }
  const remote = { ...common, backend, quick_install: false, summary: s3Summary, bucket_verified: false,
    source: "Check the selected source revision for docs/brandprism/storage.md and compose.brandprism.s3.yaml before using Docker. The toolkit alone cannot start an S3 build." };
  if (check) {
    const issues = checkS3(process.env);
    return { ...remote, ok: !issues.length, state: issues.length ? "storage_invalid" : "storage_settings_checked", issues,
      next: issues.length ? "Correct the listed settings locally. Never paste credentials into chat." :
        "Only setting formats passed. " + s3Setup + " Confirm the destination in Settings and verify an authorized test upload and download." };
  }
  return { ...remote, ok: true, state: "storage_plan",
    questions: ["Amazon S3 or a compatible service?", "Which private bucket, region and dedicated prefix?",
      "For a compatible service, what HTTPS origin and path style does the provider require?"],
    required: ["BRANDPRISM_ASSET_STORAGE=s3", "BRANDPRISM_S3_BUCKET", "BRANDPRISM_S3_REGION",
      "BRANDPRISM_S3_ACCESS_KEY_ID_FILE", "BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE"],
    optional: ["BRANDPRISM_S3_ENDPOINT", "BRANDPRISM_S3_PATH_STYLE", "BRANDPRISM_S3_PREFIX", "BRANDPRISM_S3_SESSION_TOKEN_FILE"],
    credentials: "Use separate absolute file paths. Temporary credentials require a launcher that also mounts the session token.",
    next: s3Setup + " The owner supplies private key files outside the library. Run storage s3 --check in the configured shell. Existing versions stay in their original store." };
}

// The pinned installer has a single local volume. Never let it silently discard
// a requested object store or settings retained to read earlier remote versions.
function storageGate(found, storage, install, env) {
  if (found.state === "ready" && storage) {
    return { ok: false, state: "storage_confirmation_required", requested: storage, url: found.url, guide: storageGuide,
      next: "Keep this library. Ask its owner to verify the destination in Settings → Content → Managed Files. After confirmation, connect with start --url URL without a storage flag." };
  }
  if (found.state !== "absent" || (!install && storage !== "s3")) {
    return null;
  }
  const custom = Object.keys(env).some(key => /^BRANDPRISM_(S3|ASSET_STORAGE)/i.test(key) && env[key] &&
    !(key === "BRANDPRISM_ASSET_STORAGE" && env[key] === "local"));
  if (storage === "s3" || custom) {
    return { ok: false, state: "storage_setup_required", guide: storageGuide, installed: false,
      next: s3Setup + " Review the selected storage and run storage s3 for the setup checklist." };
  }
  return null;
}

// prepareLibrary never starts, updates or replaces an existing installation.
export async function prepareLibrary({ url, install, storage, progress }, inspect = discover, installer = manage, env = process.env) {
  const found = await inspect({ url });
  const gate = storageGate(found, storage, install, env);
  if (gate) {
    return gate;
  }
  if (found.state !== "absent" || !install || url !== undefined) {
    return found;
  }
  progress?.({ state: "installing", next: "Downloading and verifying the private library. Allow time for about 900 MB." });
  const installed = await installer("install");
  if (!installed.ok || installed.url !== found.url) {
    throw new Error();
  }
  const checked = await inspect({ url: installed.url });
  return { ...checked, installed: true, version: installed.version };
}

// The receipt contains the verified scope and revision. Kit content is opt-in.
export async function verifyConnection(client, colors = false) {
  const tools = await client.tools();
  if (!tools.includes("list_brands") || !tools.includes("get_brand_kit")) {
    throw new Error();
  }
  const brands = await client.call("list_brands", { limit: 2 });
  const uid = brands?.items?.[0]?.uid;
  if (!uid || brands.items.length !== 1 || brands.truncated) {
    throw new Error();
  }
  const kit = await client.call("get_brand_kit", { brand_uid: uid });
  if (kit?.brand?.uid !== uid || !Number.isSafeInteger(kit.revision) || kit.revision < 1) {
    throw new Error();
  }
  return { ok: true, state: "connected", brand_uid: uid, kit_revision: kit.revision, tools,
    ...(colors ? { colors: { primary: kit.primary_color, secondary: kit.secondary_color, palette: kit.palette ?? [] } } : {}) };
}

// Only a newly generated, token-free loopback URL can be passed to the OS.
function openPage(link) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/connect\/[A-Za-z0-9_-]+$/.test(link)) {
    throw new Error();
  }
  const [executable, ...args] = process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler"]
    : [process.platform === "darwin" ? "/usr/bin/open" : "xdg-open"];
  execFile(executable, [...args, link], { windowsHide: true, timeout: 10000 }, () => {});
}

async function profileFor(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > 16384) {
    throw new Error();
  }
  const profile = JSON.parse(await readFile(file, "utf8"));
  const { endpoint, issuer } = connection(profile);
  if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/$/.test(issuer)) {
    throw new Error();
  }
  return { profile: publicProfile(profile, endpoint), url: issuer };
}

// clientConfig emits only launch arguments. Nothing is written to the host's configuration.
export function clientConfig(file, format = "json") {
  const command = process.execPath;
  const args = [import.meta.filename, "stdio", "--profile", resolve(file), "--open"];
  if (format === "codex") {
    return `[mcp_servers.brandprism]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 180`;
  }
  if (format === "vscode") {
    return { servers: { brandprism: { type: "stdio", command, args } } };
  }
  return { mcpServers: { brandprism: { command, args } } };
}

async function request(client, tools, input, context) {
  const { op, name, arguments: args = {}, asset, file, fields, receipt } = input;
  if (op === "import" && (!input.submit || tools.includes("upload_asset"))) {
    return importSource(input, { ...context, client });
  }
  if (op === "tools") {
    return client.toolPage(input.cursor);
  }
  if (op === "preview" && tools.includes("preview_asset")) {
    const { data, ...meta } = await client.preview(asset);
    await writeFile(file, data, { mode: 0o600, flag: "wx" });
    return meta;
  }
  if (op === "download" && tools.includes("download_asset")) {
    return client.download(asset, file);
  }
  if (op === "status" && tools.includes("get_submission_status")) {
    return client.submissionStatus(receipt);
  }
  if (op === "submit" && tools.includes(fields?.uid ? "create_asset_version" : "upload_asset") &&
      Number.isSafeInteger(fields?.expected_kit_revision)) {
    return client.submit(file, fields);
  }
  if (op !== undefined || !tools.includes(name) ||
      ["upload_asset", "create_asset_version", "download_asset", "preview_asset"].includes(name)) {
    throw new Error();
  }
  return client.call(name, args);
}

// Shell agents can continue within one consent. A tool response never becomes a command.
export async function session(client, tools, input = process.stdin, report = json, context = {}) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const frame of frames(input)) {
    try {
      if (!frame) {
        throw new Error();
      }
      const value = JSON.parse(decoder.decode(frame));
      if (value?.op === "close") {
        break;
      }
      const result = await request(client, tools, value, context);
      report({ ok: value?.op !== "import" || result.state !== "interrupted", result });
    } catch (error) {
      if (error instanceof ImportError) {
        report({ ok: false, next: error.message });
        continue;
      }
      report({ ok: false, next: "Check the request, permissions, target and version. Verify any draft before retrying." });
    }
  }
}

// Answer MCP initialization immediately. Request consent on first discovery or call.
async function bridge(connect) {
  let pending;
  const controller = new AbortController();
  const get = () => pending ??= connect(controller.signal);
  return serveStdio({
    abort: () => controller.abort(),
    toolPage: async cursor => (await get()).toolPage(cursor),
    callTool: async (name, args) => (await get()).callTool(name, args),
    close: async () => {
      const client = await pending?.catch(() => null);
      await client?.close();
    },
  });
}

export async function main(args) {
  if (!args.length || (args.length === 1 && ["--help", "-h"].includes(args[0]))) {
    console.log(help);
    return 0;
  }
  let next = "Check options with --help. Use Node 24.15 or newer.";
  try {
    const [major, minor] = process.versions.node.split(".").map(Number);
    if (major < 24 || (major === 24 && minor < 15)) {
      throw new Error();
    }
    const options = argumentsFor(args);
    const { command, profile: file } = options;
    if (command === "storage") {
      const report = storagePlan(options.backend, options.check);
      json(report);
      return report.ok ? 0 : 1;
    }
    let transfer, status = 0;
    if (command === "import") {
      next = "Choose an accessible folder or valid ZIP. Inspect the local preview before submitting.";
      transfer = { ...options, asArchive: options["as-archive"],
        limit: options.limit === undefined ? undefined : Number(options.limit),
        briefRevision: options["brief-revision"] === undefined ? undefined : Number(options["brief-revision"]) };
      if (!options.submit) {
        json(await importSource(transfer));
        return 0;
      }
    }
    next = "Use the exported local BrandPrism JSON profile from the selected library.";
    const saved = file && await profileFor(file);
    if (command === "config") {
      const config = clientConfig(file, options.format);
      console.log(typeof config === "string" ? config : JSON.stringify(config, null, 2));
      return 0;
    }
    next = "Check Docker, network access and the original installation. Preserve existing files and volumes.";
    const result = await prepareLibrary({ url: options.url ?? saved?.url, install: options.install, storage: options.storage, progress: diagnostic });
    if (!result.ok || ["discover", "setup"].includes(command)) {
      (command === "stdio" ? diagnostic : json)(result);
      return result.ok || (command === "discover" && result.state === "absent") ? 0 : 1;
    }
    next = "Check the local profile, callback port, browser approval and one saved brand. Reconnect if consent expired.";
    async function connect(signal) {
      const owner = await pair({ signal, url: result.url, profile: saved?.profile, fresh: result.installed, announce(link) {
        (command === "stdio" ? diagnostic : json)({ state: "owner_required", url: result.url, owner_url: link,
          next: "Open this temporary link on the library computer. Only the owner should sign in and approve." });
        if (options.open) {
          openPage(link);
        }
      } });
      try {
        const receipt = await verifyConnection(owner.client, options.colors);
        if (options["save-profile"]) {
          next = "Choose a new private profile path. Existing files are never replaced.";
          await writeFile(options["save-profile"], JSON.stringify(owner.profile, null, 2) + "\n", { mode: 0o600, flag: "wx" });
        }
        if (command === "start") {
          json({ ...receipt, url: result.url, session: !!options.session });
        }
        if (options.session || transfer) {
          const { endpoint, client_id } = connection(owner.profile);
          const context = { endpoint, client_id, brand_uid: receipt.brand_uid, kit_revision: receipt.kit_revision };
          if (options.session) {
            await session(owner.client, receipt.tools, process.stdin, json, context);
          } else {
            next = "Verify source, journal, profile and upload permission. Check uncertain drafts before retrying.";
            const result = await importSource(transfer, { ...context, client: owner.client, progress: diagnostic });
            json(result);
            if (result.state === "interrupted") {
              status = 1;
            }
          }
        }
        return owner.client;
      } catch (error) {
        await owner.client.close();
        throw error;
      }
    }
    if (command === "stdio") {
      await bridge(connect);
    } else {
      await (await connect()).close();
    }
    return status;
  } catch (error) {
    diagnostic({ ok: false, state: "failed", next: error instanceof ImportError ? error.message : next });
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
