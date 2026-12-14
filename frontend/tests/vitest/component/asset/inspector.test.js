import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import api from "common/api";
import Inspector from "component/asset/inspector.vue";
import ManagedLinks from "component/asset/managed-links.vue";
import { createPhotoStub } from "../../helpers/photo-views";
import "../../fixtures";

let wrapper, get;

beforeEach(() => {
  get = vi.spyOn(api, "get");
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("asset inspector", () => {
  const dialogs = HTMLDialogElement.prototype;
  const original = { showModal: dialogs.showModal, close: dialogs.close };
  const photo = (name) => createPhotoStub({
    UID: name, Hash: name, Title: name, FileName: name + ".png",
    thumbnailUrl: (size) => "/" + name + "/" + size,
    Details: { Artist: "Local " + name },
    Files: [{ Width: 640, Height: 480, FileType: "png" }],
  });
  const photos = [
    { ...photo("Cover"), Variants: [photo("Blue"), photo("Amber")] },
    { ...photo("Next"), Variants: [photo("Rose"), photo("Slate")] },
  ];
  const response = (UID, details = {}) => ({ data: { UID, Details: { Artist: "Remote " + UID, ...details } } });

  function render(demo = true, props = {}) {
    wrapper = mount(Inspector, {
      props: { photos, index: 0, ...props },
      global: { mocks: { $staticDemo: demo } },
    });
  }

  beforeEach(() => {
    dialogs.showModal = vi.fn();
    dialogs.close = vi.fn();
    get.mockImplementation(async (url) => response(url.split("/").pop()));
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    for (const [key, value] of Object.entries(original)) {
      if (value) {
        dialogs[key] = value;
      } else {
        delete dialogs[key];
      }
    }
  });

  it("keeps the selected variation in the thumbnail, JPEG download and preview, resetting on navigation", async () => {
    render();
    expect(wrapper.get('[aria-label="Previous Asset"]').element.disabled).toBe(true);
    await wrapper.get('[aria-label="Variation 2"]').trigger("click");
    expect(wrapper.get('[aria-pressed="true"]').attributes("aria-label")).toBe("Variation 2");
    expect(wrapper.get(".hero-preview img").attributes("src")).toBe("/Amber/fit_720");
    expect(wrapper.get("footer a").attributes("download")).toBe("Amber.jpg");
    expect(wrapper.get("footer a").attributes("href")).toBe("/Amber/fit_1920");
    await wrapper.get(".hero-preview").trigger("click");
    expect(wrapper.emitted("preview")).toEqual([[0, 1]]);
    wrapper.get(".inspector-body").element.scrollTop = 42;
    await wrapper.get('[aria-label="Next Asset"]').trigger("click");
    expect(wrapper.emitted("change")).toEqual([[1]]);
    await wrapper.setProps({ index: 1 });
    await flushPromises();
    expect(wrapper.get(".inspector-body").element.scrollTop).toBe(0);
    expect(wrapper.get("h2").text()).toBe("Rose");
    expect(wrapper.get('[aria-label="Next Asset"]').element.disabled).toBe(true);
    expect(wrapper.get("dl").text()).toContain("Remote Rose");
    expect(wrapper.get("footer a").attributes("download")).toBe("Rose.jpg");
  });

  it.each(["resolve", "reject"])("ignores an earlier variation's late %s after changing the selection", async (outcome) => {
    const previous = Promise.withResolvers();
    get.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(response("Amber", { Keywords: "Brand, packaging, Brand, ," }));
    render();
    expect(wrapper.text()).toContain("Local Blue");
    await wrapper.get('[aria-label="Variation 2"]').trigger("click");
    await flushPromises();
    expect(get.mock.calls.map(([url]) => url)).toEqual(["photos/Blue", "photos/Amber"]);
    previous[outcome](response("Blue", { Keywords: "stale" }));
    await flushPromises();
    expect(wrapper.text()).toContain("Remote Amber");
    expect(wrapper.text()).not.toContain("Blue");
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    const tags = wrapper.findAll(".inspector-keywords button");
    expect(tags.map((tag) => tag.text())).toEqual(["Brand", "packaging"]);
    await tags[1].trigger("click");
    expect(wrapper.emitted("search")).toEqual([["packaging"]]);
  });

  it("falls back to file metadata on request failure and rejects a mismatched photo response", async () => {
    get.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(response("Blue"));
    render();
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain("unavailable");
    expect(wrapper.get("dl").text()).toContain("Local Blue");
    expect(wrapper.get("dl").text()).toContain("640 × 480 px");
    await wrapper.get('[aria-label="Variation 2"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.get("dl").text()).toContain("Local Amber");
    expect(wrapper.get("dl").text()).not.toContain("Remote Blue");
  });

  it("edits and manages the indexed photo in native mode, without demo controls", async () => {
    render(false, { canManage: true, canEdit: true });
    await flushPromises();
    expect(wrapper.find(".inspector-options, footer a").exists()).toBe(false);
    expect(get).toHaveBeenCalledWith("photos/Cover");
    await wrapper.get("footer .inspector-action").trigger("click");
    await wrapper.get("footer button:last-child").trigger("click");
    expect(wrapper.emitted("manage")).toEqual([[photos[0]]]);
    expect(wrapper.emitted("edit")).toEqual([[0]]);
    await wrapper.trigger("cancel");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
});

describe("managed share links", () => {
  const asset = { UID: "asset1", Version: 3, ApprovalState: "approved", ExpiresAt: "2030-02-05" };
  const path = "assets/asset1/links";
  const link = { UID: "link1", Version: 3, CreatedAt: "2030-02-02T12:00:00Z", ExpiresAt: "2030-02-06T00:00:00Z" };
  const created = { ...link, Path: "/subpath/api/v1/public/asset-links/new" };
  let post, revoke;

  async function render(overrides = {}) {
    wrapper = mount(ManagedLinks, { props: { asset: { ...asset, ...overrides } } });
    await flushPromises();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-02-02T12:00:00Z"));
    get.mockImplementation(async () => ({ data: [] }));
    post = vi.spyOn(api, "post").mockResolvedValue({ data: created });
    revoke = vi.spyOn(api, "delete").mockResolvedValue({ status: 204 });
  });

  it("pins the chosen lifetime to the approved revision, shows the server expiry and removes the one-time URL on revoke", async () => {
    await render();
    expect(get).toHaveBeenCalledWith(path, expect.anything());
    expect(wrapper.get("select").element.value).toBe("7");
    await wrapper.get("select").setValue("30");
    await wrapper.get(".create-link").trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith(path, { Version: 3, Days: 30 }, expect.anything());
    const output = wrapper.get("#new-share-url").element;
    expect(output.readOnly).toBe(true);
    expect(output.value).toBe(window.location.origin + created.Path);
    const expiry = new Date(link.ExpiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    expect(wrapper.get(".active-link").text()).toContain(expiry);
    await wrapper.get(".active-link button").trigger("click");
    await flushPromises();
    expect(revoke).toHaveBeenCalledWith(path + "/link1", expect.anything());
    expect(wrapper.find(".active-link, .link-output").exists()).toBe(false);
  });

  it.each([
    { ApprovalState: "draft" }, { ApprovalState: "in_review" }, { ExpiresAt: "2030-02-01" }, { StartsAt: "2030-02-04" },
    { Delivery: "no_links" }, { Delivery: "team_only" },
  ])("blocks creation while retaining revocation for %o", async (overrides) => {
    get.mockResolvedValueOnce({ data: [link] });
    await render(overrides);
    expect(wrapper.find(".create-link, .link-output").exists()).toBe(false);
    await wrapper.get(".active-link button").trigger("click");
    await flushPromises();
    expect(revoke).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps rights valid through the UTC expiry date and clears the URL when approval changes", async () => {
    vi.setSystemTime(new Date("2030-02-05T23:59:59Z"));
    await render();
    await wrapper.get(".create-link").trigger("click");
    await flushPromises();
    expect(wrapper.find(".link-output").exists()).toBe(true);
    await wrapper.setProps({ asset: { ...asset, ApprovalState: "draft" } });
    await flushPromises();
    expect(wrapper.find(".create-link, .link-output, .active-link").exists()).toBe(false);
  });

  it("keeps a link visible on failed revocation and allows retry", async () => {
    get.mockResolvedValueOnce({ data: [link] });
    revoke.mockRejectedValueOnce(new Error("offline"));
    await render();
    await wrapper.get(".active-link button").trigger("click");
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.get(".active-link button").element.disabled).toBe(false);
    await wrapper.get(".active-link button").trigger("click");
    await flushPromises();
    expect(wrapper.find('[role="alert"], .active-link').exists()).toBe(false);
  });

  it("can reach and revoke active links beyond the first page", async () => {
    get.mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, i) => ({ ...link, UID: "share-" + i })) });
    await render();
    get.mockResolvedValueOnce({ data: [link] });
    await wrapper.get(".load-links").trigger("click");
    await flushPromises();
    expect(get.mock.lastCall[1].params).toEqual({ count: 100, offset: 100 });
    expect(wrapper.find(".load-links").exists()).toBe(false);
    await wrapper.findAll(".active-link button").at(-1).trigger("click");
    expect(revoke.mock.lastCall[0]).toBe(path + "/link1");
  });

  it("rejects a cross-origin share URL", async () => {
    post.mockResolvedValueOnce({ data: { ...created, Path: "//other.invalid/download" } });
    await render();
    await wrapper.get(".create-link").trigger("click");
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.find(".link-output, .active-link").exists()).toBe(false);
  });

  it("aborts a stale list when the asset changes and ignores a late reply", async () => {
    const previous = Promise.withResolvers();
    get.mockReturnValueOnce(previous.promise);
    await render();
    await wrapper.setProps({ asset: { ...asset, UID: "asset2" } });
    expect(get.mock.calls[0][1].signal.aborted).toBe(true);
    expect(get.mock.lastCall[0]).toBe("assets/asset2/links");
    previous.resolve({ data: [link] });
    await flushPromises();
    expect(wrapper.find(".active-link").exists()).toBe(false);
  });

  it("does not leak a pending share URL into a new revision", async () => {
    const previous = Promise.withResolvers();
    post.mockReturnValueOnce(previous.promise);
    await render();
    await wrapper.get(".create-link").trigger("click");
    expect(wrapper.get(".create-link").element.disabled).toBe(true);
    await wrapper.setProps({ asset: { ...asset, Version: 4 } });
    expect(post.mock.calls[0][2].signal.aborted).toBe(true);
    previous.resolve({ data: created });
    await flushPromises();
    expect(wrapper.find(".link-output, .active-link").exists()).toBe(false);
    expect(wrapper.get(".create-link").element.disabled).toBe(false);
  });
});
