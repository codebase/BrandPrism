import { Selector, t } from "testcafe";

// assertNoMapControls checks a populated library or share for retired map actions.
export async function assertNoMapControls() {
  await t.expect(Selector(".nav-places, .action-location, .map-control, .maplibregl-map, .p-map").exists).notOk();
}
