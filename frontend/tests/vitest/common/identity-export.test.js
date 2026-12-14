import { Buffer } from "node:buffer";
import { createHash, webcrypto } from "node:crypto";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "common/api";
import { archiveLimit } from "common/managed-assets";
import { identityArchive, identityColors, identityCSS, identityLogo } from "common/identity-export";

// Read stored ZIP members independently, including non-UTF8 artwork.
async function unpack(blob) {
  expect(blob.type).toBe("application/zip");
  const data = Buffer.from(await blob.arrayBuffer());
  let offset = 0;
  const files = new Map();
  while (data.readUInt32LE(offset) === 0x04034b50) {
    const nameStart = offset + 30;
    const nameEnd = nameStart + data.readUInt16LE(offset + 26);
    const name = data.toString("utf8", nameStart, nameEnd);
    const end = nameEnd + data.readUInt32LE(offset + 18);
    const bytes = data.subarray(nameEnd, end);
    expect(data.readUInt32LE(offset + 14)).toBe(crc32(bytes));
    expect(files.has(name)).toBe(false);
    files.set(name, bytes);
    offset = end;
  }
  expect(data.readUInt32LE(offset)).toBe(0x02014b50);
  expect(data.readUInt16LE(data.length - 12)).toBe(files.size);
  return files;
}

describe("Saved brand colors", () => {
  it("preserves order and disambiguates CSS identifiers without emitting arbitrary strings", () => {
    const brand = {
      PrimaryColor: "#1c2d3e", SecondaryColor: "#ffffff",
      Palette: ["Primary", "Café 2", "Cafe-2", "雪", "白", "};@import url(evil);/*"].map(Name => ({ Name, Hex: "#1234AB" })),
      Typography: "url(private)", Guidelines: "@import 'secret';",
    };
    const colors = identityColors(brand);
    expect(colors.map(color => color.Name)).toEqual(["Primary", "Secondary", ...brand.Palette.map(color => color.Name)]);
    expect(colors.map(color => color.Token)).toEqual(["primary", "secondary", "primary-2", "cafe-2", "cafe-2-2",
      "color", "color-2", "import-url-evil"].map(suffix => "--brand-" + suffix));
    expect(colors[0].Hex).toBe("#1C2D3E");
    const css = identityCSS(brand);
    expect(css).toMatch(/^:root \{\n(?: {2}--brand-[a-z0-9-]+: #[0-9A-F]{6};\n){8}\}\n$/);
    for (const { Hex, Token } of colors) {
      expect(css).toContain(Token + ": " + Hex + ";");
    }
  });

  it("omits missing and malformed colors from the preview", () => {
    expect(identityColors({})).toEqual([]);
    expect(identityColors({ PrimaryColor: "red", Palette: [null, { Name: "One", Hex: "#123456;" }] })).toEqual([]);
    expect(identityColors({ SecondaryColor: "#ffeedd" })).toEqual([{ Name: "Secondary", Hex: "#FFEEDD", Token: "--brand-secondary" }]);
  });
});

describe("Private identity delivery", () => {
  const official = "a000000000000001", variant = "a000000000000002";
  const urls = { brand: "brands/b000000000000001", logo: "assets/" + official, variant: "assets/" + variant };
  let controller, brand, records, bytes, get, during;
  const downloads = () => get.mock.calls.filter(([url]) => url.endsWith("/download"));

  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    controller = new AbortController();
    brand = {
      UID: "b000000000000001", Name: "North", Revision: 4, PrimaryColor: "#00BBCC", SecondaryColor: "#FFEEDD",
      Palette: [{ Name: "Ocean", Hex: "#151515", Other: "secret swatch" }], Typography: "Inter, 18px",
      Guidelines: "Use 1em clearance.", LogoAssetID: official,
      LogoVariants: [{ Name: "Inversé", AssetID: variant, Internal: "secret logo" }],
      Campaigns: [{ Name: "secret brief" }], Private: "secret note",
    };
    bytes = { [official]: Buffer.from([0, 12, 32, 254]), [variant]: Buffer.from("<svg/>") };
    const logo = (uid, file, mime) => ({
      UID: uid, BrandID: brand.UID, Version: 3, VersionUID: "v" + uid.slice(1),
      Type: mime === "image/png" ? "image" : "vector", FileName: file, MimeType: mime,
      ApprovalState: uid === official ? "approved" : "published",
      FileSize: bytes[uid].length, FileHash: createHash("sha256").update(bytes[uid]).digest("hex"),
      CanDownload: true, License: "Internal use only.\nPrint prohibited.", CreditLine: "Studio Y",
      RightsOwner: "North", Delivery: uid === official ? "team_only" : "no_links",
      StartsAt: "2000-01-01", ExpiresAt: "2099-01-01",
      History: [{ Note: "secret history" }], AIPrompt: "secret prompt", Internal: "secret audit",
    });
    records = {
      [official]: logo(official, "../../Logo.png", "image/png"),
      [variant]: logo(variant, "logo.SVG", "image/svg+xml"),
    };
    during = null;
    get = vi.spyOn(api, "get").mockImplementation(async (url, options) => {
      expect(options.signal).toBe(controller.signal);
      const [, uid] = url.split("/");
      if (url.endsWith("/download")) {
        const data = new Blob([bytes[uid]]);
        during?.(uid);
        return { data };
      }
      return { data: structuredClone(url === urls.brand ? brand : records[uid]) };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("exports both approved assignments, CSS and text, excluding campaign and audit data", async () => {
    during = () => brand.Campaigns.push({ Brief: "another secret" });
    const blob = await identityArchive(brand, controller.signal);
    const files = await unpack(blob);
    expect([...files.keys()].sort()).toEqual(["Colors.css", "Colors.txt", "Guidelines.txt", "Logo-01-official-logo.png",
      "Logo-02-inverse.svg", "Manifest.txt", "Typography.txt"]);
    expect(files.get("Logo-01-official-logo.png")).toEqual(bytes[official]);
    expect(files.get("Logo-02-inverse.svg")).toEqual(bytes[variant]);
    expect(files.get("Colors.css").toString()).toBe(identityCSS(brand));
    expect(files.get("Colors.txt").toString()).toContain("Ocean\t#151515\t--brand-ocean");
    expect(files.get("Guidelines.txt").toString()).toBe(brand.Guidelines);
    expect(files.get("Typography.txt").toString()).toBe(brand.Typography);
    const manifest = files.get("Manifest.txt").toString();
    for (const item of ["North", "Kit revision 4", "Official Logo", "Inversé", "Version 3", "Internal use only.", "Print prohibited.",
      "Studio Y", "team_only", "no_links", "2000-01-01", "2099-01-01"]) {
      expect(manifest).toContain(item);
    }
    expect(Buffer.from(await blob.arrayBuffer()).toString()).not.toMatch(/secret|Campaigns|AIPrompt/);
    expect(downloads().map(([, config]) => config.params)).toEqual([
      { version: records[official].VersionUID, approved: true },
      { version: records[variant].VersionUID, approved: true, allow_published: true },
    ]);
    expect(get.mock.calls.map(([url]) => url)).toEqual([urls.brand, urls.logo, urls.variant, urls.logo + "/download",
      urls.variant + "/download", urls.logo, urls.variant, urls.brand]);
  });

  it("exports metadata only for kits with no assigned logos", async () => {
    brand.LogoAssetID = "";
    brand.LogoVariants = [];
    const files = await unpack(await identityArchive(brand, controller.signal));
    expect(files.size).toBe(5);
    expect(get.mock.calls.map(([url]) => url)).toEqual([urls.brand, urls.brand]);
  });

  it("uses neutral names for unsafe extensions, preserving the original in the rights record", async () => {
    records[variant].FileName = "x.exe";
    const files = await unpack(await identityArchive(brand, controller.signal));
    expect(files.has("Logo-02-inverse.bin")).toBe(true);
    expect(files.get("Manifest.txt").toString()).toContain("x.exe");
  });

  it.each([
    { Revision: 5 }, { UID: "other" }, { Name: "New" }, { LogoAssetID: "" }, { LogoVariants: [] },
    { Typography: "changed" }, { Guidelines: "changed" }, { SecondaryColor: "#123456" }, { Palette: [] }, { DeletedAt: "today" },
  ])("blocks a stale or missing kit before any original is read, %j", async patch => {
    const shown = structuredClone(brand);
    Object.assign(brand, patch);
    await expect(identityArchive(shown, controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(0);
  });

  it.each([
    { BrandID: "another" }, { CanDownload: false }, { ApprovalState: "in_review" }, { VersionUID: "" }, { UID: official },
    { DeletedAt: "today" }, { Type: "video" }, { ExpiresAt: "1999-12-31" }, { StartsAt: "2100-01-01" },
    { FileSize: archiveLimit }, { FileSize: -1 }, { Delivery: "unknown" }, { License: { private: "secret" } },
  ])("preflights the last source before downloading the first, %j", async patch => {
    Object.assign(records[variant], patch);
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(0);
  });

  it.each([
    { CreditLine: "credit changed" }, { Delivery: "no_links" }, { License: "different" }, { RightsOwner: "other" },
    { ExpiresAt: "2098-01-01" }, { StartsAt: "2001-01-02" }, { Version: 4 }, { VersionUID: "v02" }, { CanDownload: false },
    { ApprovalState: "rejected" }, { FileName: "updated.png" }, { FileHash: "0".repeat(64) },
  ])("rejects the complete ZIP when the first logo changes during the final download, %j", async patch => {
    during = uid => {
      if (uid === variant) {
        Object.assign(records[official], patch);
      }
    };
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(2);
  });

  it("rejects a changed kit after the assets arrive, including in-place updates", async () => {
    during = () => brand.Palette[0].Hex = "#FAFAFA";
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(2);
  });

  it.each([Buffer.from([1]), Buffer.from([0, 0, 0, 0])])("rejects truncated or corrupt artwork", async bad => {
    bytes[official] = bad;
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(1);
  });

  it("stops at cancellation even if the transport returns data", async () => {
    during = () => controller.abort();
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(1);
    get.mockClear();
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });

  it("rejects a duplicate or malformed assignment before making requests", async () => {
    brand.LogoVariants[0].AssetID = official;
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    brand.LogoVariants[0].AssetID = "../other";
    await expect(identityArchive(brand, controller.signal)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });

  it("exports only the requested variant after fresh brand and asset checks", async () => {
    const blob = await identityLogo(brand, records[variant], controller.signal);
    expect(Buffer.from(await blob.arrayBuffer())).toEqual(bytes[variant]);
    expect(get.mock.calls.map(([url]) => url)).toEqual([urls.brand, urls.variant, urls.variant + "/download", urls.variant, urls.brand]);
  });

  it("will not download a newer or unassigned logo through an old selection", async () => {
    const previous = structuredClone(records[official]);
    records[official].VersionUID = "v02";
    await expect(identityLogo(brand, previous, controller.signal)).rejects.toThrow();
    brand.LogoAssetID = "";
    await expect(identityLogo(brand, records[official], controller.signal)).rejects.toThrow();
    expect(downloads()).toHaveLength(0);
  });
});
