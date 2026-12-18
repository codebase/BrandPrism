import { describe, expect, it, vi } from "vitest";
import { shallowMount } from "@vue/test-utils";
import PMetaLocationDialog from "component/meta/location/dialog.vue";

function openEditor(latlng) {
  const api = { get: vi.fn() };
  const view = { enter: vi.fn(), leave: vi.fn() };
  const editor = shallowMount(PMetaLocationDialog, {
    props: { visible: true, latlng },
    global: { mocks: { $api: api, $view: view } },
  });
  return { editor, api };
}

describe("local coordinate editor", () => {
  it("confirms coordinates on the equator without requesting a place name", async () => {
    const { editor, api } = openEditor([52, 13]);
    editor.vm.afterEnter();
    await editor.setData({ latitude: "0", longitude: "-122.52" });
    editor.vm.confirm();
    expect(editor.emitted("confirm")).toEqual([[{ lat: 0, lng: -122.52 }]]);
    expect(api.get).not.toHaveBeenCalled();
    editor.unmount();
  });

  it("rejects invalid input and discards unfinished edits on reopen", async () => {
    const { editor } = openEditor([0, 0]);
    for (const [latitude, longitude] of [["", "1"], ["91", "1"], ["-90", "-181"], ["n/a", "1"]]) {
      await editor.setData({ latitude, longitude });
      editor.vm.confirm();
    }
    expect(editor.emitted("confirm")).toBeUndefined();
    await editor.setProps({ visible: false });
    await editor.setProps({ visible: true, latlng: [40, 0] });
    editor.vm.confirm();
    expect(editor.emitted("confirm")).toEqual([[{ lat: 40, lng: 0 }]]);
    editor.unmount();
  });
});
