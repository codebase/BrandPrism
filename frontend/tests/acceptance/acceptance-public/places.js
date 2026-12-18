import { Selector } from "testcafe";
import testcafeconfig from "../../testcafeconfig.json";
import Menu from "../page-model/menu";
import { assertNoMapControls } from "../page-model/places";
import Photo from "../page-model/photo";
import Toolbar from "../page-model/toolbar";

fixture`Local location search`.page`${testcafeconfig.url}`;

const menu = new Menu();
const photo = new Photo();
const toolbar = new Toolbar();

test.meta("testID", "places-001").meta({ mode: "public" })("Common: Search indexed locations without a map", async (t) => {
  await menu.openPage("browse");
  await t.expect(Selector("div.is-photo").exists).ok();
  await menu.checkMenuItemAvailability("places", false);

  await toolbar.search("canada");
  await t.expect(toolbar.search1.value).eql("canada");
  await t.expect(await photo.getPhotoCount("all")).eql(2);
  await t.expect(Selector('div[title="Cape / Bowen Island / 2019"]').visible).ok();
  await assertNoMapControls();

  await t.click(toolbar.searchClearAction);
  await t.expect(toolbar.search1.value).eql("");
  await t.expect(Selector("div.is-photo").count).gt(2);
});
