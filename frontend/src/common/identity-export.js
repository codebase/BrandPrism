import api from "common/api";
import { zipArchive } from "common/brand-kit";
import { approvedLogo } from "common/library-setup";
import { archiveLimit, assetBlob, recordPath } from "common/managed-assets";
import { brandPath } from "common/saved-brands";

// Keep all user text out of CSS except validated hex literals and ASCII token names.
function tokenName(label) {
  return label.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").slice(0, 48).replace(/^-|-$/g, "");
}

// identityColors keeps editor order even if several labels normalize to the same name.
export function identityColors(brand) {
  const colors = [];
  const tokens = new Set(["--brand-primary", "--brand-secondary"]);
  const append = (Name, Hex, Token) => {
    if (typeof Hex === "string" && /^#[0-9a-f]{6}$/i.test(Hex)) {
      colors.push({ Name, Hex: Hex.toUpperCase(), Token });
    }
  };
  append("Primary", brand.PrimaryColor, "--brand-primary");
  append("Secondary", brand.SecondaryColor, "--brand-secondary");
  if (Array.isArray(brand.Palette)) {
    for (const color of brand.Palette) {
      if (typeof color?.Name !== "string" || !color.Name.trim()) {
        continue;
      }
      const base = "--brand-" + (tokenName(color.Name) || "color");
      let token = base;
      for (let suffix = 2; tokens.has(token); suffix++) {
        token = base + "-" + suffix;
      }
      tokens.add(token);
      append(color.Name, color.Hex, token);
    }
  }
  return colors;
}

// identityCSS is shared by the Colors page and the private kit archive.
export function identityCSS(brand) {
  const properties = identityColors(brand).map(({ Token, Hex }) => "  " + Token + ": " + Hex + ";");
  return ":root {\n" + properties.join("\n") + "\n}\n";
}

function check(valid) {
  if (!valid) {
    throw new Error("Brand or logo changed or unavailable");
  }
}

const identifier = value => typeof value === "string" && /^[a-z0-9_-]{1,42}$/i.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;

// Snapshot only identity fields. A campaign, brief or audit record must never enter an export.
function identity(brand) {
  check(identifier(brand?.UID) && positive(brand.Revision) && !brand.DeletedAt && typeof brand.Name === "string" && brand.Name.trim());
  const { UID, Name, Revision, LogoAssetID = "", LogoVariants = [], PrimaryColor = "", SecondaryColor = "",
    Palette = [], Typography = "", Guidelines = "" } = brand;
  check(Array.isArray(Palette) && Palette.length <= 24 && Array.isArray(LogoVariants) && LogoVariants.length <= 12);
  check([Typography, Guidelines, PrimaryColor, SecondaryColor, LogoAssetID].every(value => typeof value === "string"));
  const kit = {
    UID, Name, Revision, LogoAssetID, PrimaryColor, SecondaryColor, Typography, Guidelines,
    Palette: Palette.map(({ Name, Hex }) => ({ Name, Hex })),
    LogoVariants: LogoVariants.map(({ Name, AssetID }) => ({ Name, AssetID })),
  };
  check(identityColors(kit).length === Palette.length + Number(!!PrimaryColor) + Number(!!SecondaryColor));
  return kit;
}

function assignedLogos(kit) {
  const logos = kit.LogoVariants.slice();
  if (kit.LogoAssetID) {
    logos.unshift({ Name: "Official Logo", AssetID: kit.LogoAssetID });
  }
  check(logos.every(item => identifier(item.AssetID) && typeof item.Name === "string" && item.Name.trim()));
  check(new Set(logos.map(item => item.AssetID)).size === logos.length);
  return logos;
}

// Compare terms separately from the version, since an edit can keep the same file.
function logoDetails(asset, brandUID, uid) {
  check(asset?.UID === uid && approvedLogo(asset, brandUID) && asset.CanDownload === true &&
    identifier(asset.VersionUID) && positive(asset.Version) && positive(asset.FileSize) && asset.FileSize <= archiveLimit &&
    typeof asset.FileName === "string" && asset.FileName && typeof asset.MimeType === "string" && asset.MimeType);
  const { UID, VersionUID, Version, FileName, MimeType, FileHash, FileSize, ApprovalState, Type, License = "",
    RightsOwner = "", CreditLine = "", Delivery = "", StartsAt = "", ExpiresAt = "" } = asset;
  check([License, RightsOwner, CreditLine, StartsAt, ExpiresAt].every(value => typeof value === "string"));
  check(deliveryRules.has(Delivery));
  return { UID, VersionUID, Version, FileName, MimeType, FileHash, FileSize, ApprovalState, Type, License,
    RightsOwner, CreditLine, Delivery, StartsAt, ExpiresAt, BrandID: brandUID, CanDownload: true };
}

async function read(path, signal) {
  signal.throwIfAborted();
  const { data } = await api.get(path, { signal });
  signal.throwIfAborted();
  return data;
}

async function logoBytes(asset, signal) {
  signal.throwIfAborted();
  const blob = await assetBlob(asset, signal, null, true);
  signal.throwIfAborted();
  check(blob.size === asset.FileSize);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  check(bytes.length === asset.FileSize);
  // Web Crypto may be absent on a private HTTP origin.
  if (asset.FileHash && globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    check(Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") === asset.FileHash);
  }
  signal.throwIfAborted();
  return bytes;
}

// Select exact assignments before fetching any bytes, cap memory use and
// recheck all sources after transfer. Never substitute a partial or newer kit.
async function transfer(kit, selected, signal) {
  const logos = assignedLogos(kit);
  const items = selected ? logos.filter(logo => logo.AssetID === selected.UID) : logos;
  if (selected) {
    check(items.length === 1);
  }
  const checkKit = async () => {
    const current = identity(await read(brandPath(kit.UID), signal));
    check(JSON.stringify(current) === JSON.stringify(kit));
  };
  const getAssets = () => Promise.all(items.map(async ({ AssetID }) => {
    const data = await read(recordPath({ UID: AssetID }), signal);
    return logoDetails(data, kit.UID, AssetID);
  }));
  await checkKit();
  const assets = await getAssets();
  if (selected) {
    check(JSON.stringify(assets[0]) === JSON.stringify(selected));
  }
  check(assets.reduce((sum, asset) => sum + asset.FileSize, 0) <= archiveLimit);
  const files = [];
  for (const [index, asset] of assets.entries()) {
    files.push({ label: items[index].Name, asset, bytes: await logoBytes(asset, signal) });
  }
  check(JSON.stringify(assets) === JSON.stringify(await getAssets()));
  await checkKit();
  signal.throwIfAborted();
  check(assets.every(asset => approvedLogo(asset, kit.UID)));
  return files;
}

// identityLogo rechecks the exact record the user saw in Logos.
export async function identityLogo(brand, asset, signal) {
  const kit = identity(brand);
  const selected = logoDetails(asset, kit.UID, asset?.UID);
  const [file] = await transfer(kit, selected, signal);
  return new Blob([file.bytes], { type: "application/octet-stream" });
}

// Only accept known artwork suffixes. Never use a server-provided path.
const imageExtensions = new Map([
  ["image/png", "png"], ["image/jpeg", "jpg"], ["image/gif", "gif"], ["image/webp", "webp"],
  ["image/svg+xml", "svg"], ["image/avif", "avif"], ["image/tiff", "tiff"], ["image/heic", "heic"],
  ["image/bmp", "bmp"], ["image/x-icon", "ico"],
]);

function extension(asset) {
  const ext = asset.FileName.split(".").pop().toLowerCase();
  const expected = imageExtensions.get(asset.MimeType);
  if (ext === expected || (ext === "jpeg" && expected === "jpg") || (ext === "tif" && expected === "tiff")) {
    return ext;
  }
  if (asset.Type === "vector" && ["ai", "eps", "svgz"].includes(ext)) {
    return ext;
  }
  return "bin";
}

// Quoting keeps newlines in license text from resembling other manifest entries.
function quoted(text) {
  return text ? JSON.stringify(text) : "Not recorded";
}

const deliveryRules = new Map([
  ["", "No additional restriction"],
  ["no_links", "External links disabled (no_links)"],
  ["team_only", "Team only. External links and agent access disabled (team_only)"],
]);

// identityArchive contains only the signed-in user's selected identity and authorized files.
export async function identityArchive(brand, signal) {
  const kit = identity(brand);
  const logos = await transfer(kit, null, signal);
  const colors = identityColors(kit);
  const files = {
    "Colors.css": identityCSS(kit),
    "Colors.txt": colors.map(({ Name, Hex, Token }) => [Name, Hex, Token].join("\t")).join("\n") + "\n",
    "Typography.txt": kit.Typography,
    "Guidelines.txt": kit.Guidelines,
  };
  const manifest = [
    "Brand " + quoted(kit.Name), "Kit revision " + kit.Revision,
    "Check each file’s usage rights and required credit before use. Downloading does not grant permission to publish.",
    "Logo files " + logos.length,
  ];
  for (const [index, { label, asset, bytes }] of logos.entries()) {
    const name = "Logo-" + String(index + 1).padStart(2, "0") + "-" + (tokenName(label) || "variant") + "." + extension(asset);
    files[name] = bytes;
    manifest.push("", name, "Logo " + quoted(label), "Original file " + quoted(asset.FileName),
      "Version " + asset.Version + " · " + asset.ApprovalState, "Usage rights " + quoted(asset.License),
      "Rights owner " + quoted(asset.RightsOwner), "Credit line " + quoted(asset.CreditLine),
      "Valid from (UTC) " + (asset.StartsAt || "No start date"), "Valid through (UTC) " + (asset.ExpiresAt || "No end date"),
      "Delivery " + deliveryRules.get(asset.Delivery));
  }
  files["Manifest.txt"] = manifest.join("\n") + "\n";
  return zipArchive(files);
}
