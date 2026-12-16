import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { reactive, ref } from "vue";
import saveAs from "file-saver";
import Backup, { secureOrigin } from "page/settings/backup.vue";

vi.mock("file-saver", () => ({ default: vi.fn() }));

const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
const example = "  Example archive 🦊  ";

// archive supplies a ZIP response with the exact size reported by the server.
function archive(size = bytes.length) {
  return new Response(bytes, { headers: { "Content-Type": "application/zip", "Content-Length": String(size) } });
}

describe("Library backup", () => {
  let wrapper;

  // render mounts the private settings panel with an unrestricted administrator by default.
  function render({ config, session, disabled, staticDemo = false, route = { name: "settings_backup" } } = {}) {
    wrapper = mount(Backup, {
      global: {
        mocks: {
          $staticDemo: staticDemo,
          $route: route,
          $session: {
            isAuthenticated: () => true,
            isSuperAdmin: () => true,
            hasScope: () => false,
            getProvider: () => "local",
            getAuthToken: () => "session-example",
            ...session,
          },
          $config: {
            apiUri: "/instance/api/v1",
            isPublic: () => false,
            isDemo: () => false,
            isPortal: () => false,
            allow: () => true,
            feature: () => true,
            values: { disable: { backups: false, settings: false, ...disabled }, settings: { download: { disabled: false } } },
            ...config,
          },
        },
      },
    });
  }

  // enter fills both fields using the same input events as the browser.
  async function enter(password = example, confirmation = password) {
    await wrapper.get("#backup-password").setValue(password);
    await wrapper.get("#backup-confirm").setValue(confirmation);
  }

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubGlobal("showSaveFilePicker", undefined);
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { staticDemo: true },
    { config: { isDemo: () => true } },
    { config: { isPortal: () => true } },
    { config: { isPublic: () => true } },
    { config: { allow: (resource) => resource !== "config" } },
    { config: { allow: (resource) => resource !== "photos" } },
    { config: { feature: (name) => name !== "download" } },
    { config: { feature: (name) => name !== "settings" } },
    { config: { values: { disable: { backups: false, settings: false }, settings: { download: { disabled: true } } } } },
    { session: { isAuthenticated: () => false } },
    { session: { isSuperAdmin: () => false } },
    { session: { hasScope: () => true } },
    { session: { user: { BasePath: "restricted" } } },
    { session: { getProvider: () => "application" } },
    { disabled: { backups: true } },
    { disabled: { settings: true } },
  ])("denies restricted sessions or settings %j", async (options) => {
    render(options);
    expect(wrapper.find(".action-backup, #backup-brand-records").exists()).toBe(false);
    await wrapper.setData({ password: example, confirmation: example, includeBrandRecords: true });
    await wrapper.vm.download();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["https://library.example", true], ["http://localhost:2342", true], ["http://127.0.0.1:2342", true],
    ["http://[::1]:2342", true], ["http://library.example", false], ["http://localhost.example", false],
    ["http://127.0.0.1.example", false],
  ])("limits transport to HTTPS and local HTTP at %s", (origin, expected) => {
    expect(secureOrigin(new URL(origin))).toBe(expected);
  });

  it("keeps credentials out of the page on insecure transport", async () => {
    render();
    await wrapper.setData({ secure: false, password: example, confirmation: example, includeBrandRecords: true });
    expect(wrapper.find("input").exists()).toBe(false);
    expect(wrapper.text()).toContain("HTTPS");
    await wrapper.vm.download();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reminds self-hosted admins to protect all stores without triggering a backup or storage scan", () => {
    render();
    const reminder = wrapper.get(".backup-reminder").text();
    for (const phrase of ["Every Day", "encrypted copy off-site", "after large imports", "before upgrades", "Test your restores"]) {
      expect(reminder).toContain(phrase);
    }
    const recovery = wrapper.get(".backup-recovery").text();
    for (const phrase of ["database", "configuration", "indexed originals", "S3 objects", "same point in time", "isolated installation"]) {
      expect(recovery).toContain(phrase);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps self-hosting instructions off hosted backup screens", () => {
    render({ config: { values: { disable: { backups: false, settings: false }, workspace: { hosted: true }, settings: {} } } });
    expect(wrapper.find(".backup-reminder").exists()).toBe(false);
    expect(wrapper.get(".backup-recovery").text()).not.toContain("S3");
    expect(wrapper.find(".action-backup").exists()).toBe(true);
  });

  it("explains the private fields and recovery limits before an optional export", async () => {
    render();
    const choice = wrapper.get("#backup-brand-records");
    expect(choice.attributes("type")).toBe("checkbox");
    expect(choice.attributes("autocomplete")).toBe("off");
    expect(choice.element.checked).toBe(false);
    expect(wrapper.get("label[for=backup-brand-records]").text()).toBe("Include brand and rights records");
    const description = wrapper.get("#" + choice.attributes("aria-describedby")).text();
    expect(description).toContain("private records");
    expect(description).toContain("generation prompts, access grants and sharing permissions");
    expect(wrapper.text()).toContain("Pause edits and uploads");
    expect(wrapper.text()).toContain("separate workspace snapshot");
    expect(wrapper.get(".backup-recovery").text()).toContain("unencrypted");
    await wrapper.get(".backup-records summary").trigger("click");
    const records = wrapper.get(".backup-records").text();
    for (const field of ["logo references", "color palettes", "typography", "guidelines", "team briefs", "due dates",
      "assignments", "titles", "captions", "keywords", "usage rights", "expiry dates", "AI model"]) {
      expect(records).toContain(field);
    }
    expect(choice.element.checked).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("includes brand records for one explicitly selected export only", async () => {
    const pending = Promise.withResolvers();
    fetch.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(archive());
    render();
    const choice = wrapper.get("#backup-brand-records");
    await choice.setValue(true);
    expect(wrapper.get(".action-backup").element.disabled).toBe(true);
    await enter();
    await wrapper.get("form").trigger("submit");
    expect(choice.element.disabled).toBe(true);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/instance/api/v1/backup/library.zip", expect.objectContaining({
      method: "POST", body: JSON.stringify({ password: example, include_brand_records: true }),
    }));
    pending.resolve(archive());
    await flushPromises();
    expect(choice.element.checked).toBe(false);
    expect(choice.element.disabled).toBe(false);
    await enter();
    await wrapper.vm.download();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ password: example });
  });

  it("clears the private option and both passwords when leaving the tab", async () => {
    const route = reactive({ name: "settings_backup" });
    render({ route });
    await enter();
    await wrapper.get("#backup-brand-records").setValue(true);
    route.name = "settings_general";
    await flushPromises();
    expect(wrapper.get("#backup-password").element.value).toBe("");
    expect(wrapper.get("#backup-confirm").element.value).toBe("");
    expect(wrapper.get("#backup-brand-records").element.checked).toBe(false);
  });

  it("rechecks access when the save picker closes", async () => {
    const eligible = ref(true);
    const picker = Promise.withResolvers();
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockReturnValue(picker.promise));
    render({ session: { isSuperAdmin: () => eligible.value } });
    await enter();
    await wrapper.get("#backup-brand-records").setValue(true);
    await wrapper.get("form").trigger("submit");
    eligible.value = false;
    await flushPromises();
    expect(wrapper.find("#backup-brand-records").exists()).toBe(false);
    picker.resolve({});
    await flushPromises();
    expect(fetch).not.toHaveBeenCalled();
    expect(wrapper.vm.includeBrandRecords).toBe(false);
    expect(wrapper.vm.password).toBe("");
  });

  it("requires two empty-by-default masked fields and an exact match", async () => {
    render();
    const fields = wrapper.findAll('input[type="password"]');
    expect(fields).toHaveLength(2);
    expect(fields.every(field => field.element.value === "" && field.attributes("autocomplete") === "off")).toBe(true);
    expect(wrapper.get(".action-backup").element.disabled).toBe(true);
    await enter(example, example.trim());
    expect(wrapper.text()).toContain("Passwords do not match");
    await wrapper.vm.download();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["🦊".repeat(11), false], ["🦊".repeat(12), true], ["🦊".repeat(128), true], ["🦊".repeat(129), false],
    [" ".repeat(15), false], ["\u3000".repeat(12), false], ["control\u0000test1234", false],
    ["control\u007ftest1234", false], ["control\u009ftest1234", false], ["  spaces allowed   ", true],
  ])("validates password code points and whitespace", async (password, valid) => {
    render();
    await enter(password);
    expect(wrapper.get(".action-backup").element.disabled).toBe(!valid);
  });

  it("streams a large archive directly to a file with a same-origin session header", async () => {
    const write = vi.fn();
    const handle = { createWritable: vi.fn(async () => new WritableStream({ write })) };
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockResolvedValue(handle));
    const response = archive(1024 ** 3);
    vi.spyOn(response, "blob");
    fetch.mockResolvedValue(response);
    render();
    expect(wrapper.text()).toContain("private originals");
    expect(wrapper.text()).toContain("managed files and retained versions");
    expect(wrapper.text()).toContain("temporary space");
    expect(wrapper.find(".backup-limit").exists()).toBe(false);
    await enter();
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/instance/api/v1/backup/library.zip", expect.objectContaining({
      method: "POST", body: JSON.stringify({ password: example }),
      headers: { "X-Auth-Token": "session-example", "Content-Type": "application/json" },
      mode: "same-origin", redirect: "error", cache: "no-store",
    }));
    expect([...write.mock.calls[0][0]]).toEqual([...bytes]);
    expect(response.blob).not.toHaveBeenCalled();
    expect(wrapper.get('[role="status"]').text()).toContain("Backup saved");
    expect(wrapper.get("#backup-password").element.value).toBe("");
    expect(wrapper.get("#backup-confirm").element.value).toBe("");
  });

  it("saves complete small downloads without a native picker", async () => {
    fetch.mockResolvedValue(archive());
    render();
    expect(wrapper.get(".backup-limit").text()).toContain("256 MiB");
    await enter();
    await wrapper.vm.download();
    expect(saveAs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ size: bytes.length }), expect.stringMatching(/^BrandPrism-library-\d{4}-\d{2}-\d{2}\.zip$/));
  });

  it.each([0, 256 * 1024 ** 2 + 1])("rejects an unknown or oversized archive before buffering %i bytes", async (size) => {
    const response = archive(size);
    vi.spyOn(response, "blob");
    vi.spyOn(response.body, "cancel");
    fetch.mockResolvedValue(response);
    render();
    await enter();
    await wrapper.vm.download();
    expect(response.body.cancel).toHaveBeenCalledOnce();
    expect(response.blob).not.toHaveBeenCalled();
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("256 MiB");
  });

  it.each([[400, "requirements"], [413, "requirements"], [401, "Sign in"], [403, "Sign in"], [409, "in progress"], [429, "Too many"], [500, "disk space"], [200, "disk space"]])(
    "reports HTTP %i without saving error pages or leaking server details",
    async (status, message) => {
      fetch.mockResolvedValue(new Response("sensitive server message", { status }));
      render();
      await enter();
      await wrapper.get("#backup-brand-records").setValue(true);
      await wrapper.vm.download();
      expect(wrapper.get("#backup-brand-records").element.checked).toBe(false);
      expect(saveAs).not.toHaveBeenCalled();
      expect(wrapper.get('[role="alert"]').text()).toContain(message);
      expect(wrapper.text()).not.toContain("sensitive");
      expect(wrapper.get(".action-backup").element.disabled).toBe(true);
      expect(wrapper.get("#backup-password").element.value).toBe("");
      expect(wrapper.get("#backup-confirm").element.value).toBe("");
    }
  );

  it("never fetches when the save dialog is dismissed", async () => {
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockRejectedValue(new DOMException("Canceled", "AbortError")));
    render();
    await enter();
    await wrapper.get("#backup-brand-records").setValue(true);
    await wrapper.vm.download();
    expect(wrapper.get("#backup-brand-records").element.checked).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it("allows cancellation and suppresses duplicate requests", async () => {
    const pending = Promise.withResolvers();
    fetch.mockReturnValue(pending.promise);
    render();
    await enter();
    await wrapper.get("#backup-brand-records").setValue(true);
    await wrapper.get("form").trigger("submit");
    expect(wrapper.get("#backup-password").element.value).toBe("");
    expect(wrapper.get("#backup-confirm").element.value).toBe("");
    await wrapper.vm.download();
    expect(fetch).toHaveBeenCalledOnce();
    await wrapper.get(".action-cancel").trigger("click");
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    pending.reject(new DOMException("Canceled", "AbortError"));
    await flushPromises();
    expect(wrapper.get("#backup-brand-records").element.checked).toBe(false);
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get(".action-backup").element.disabled).toBe(true);
  });
});
