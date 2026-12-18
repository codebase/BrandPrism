import { Selector } from "testcafe";

export default class LocationDialog {
  constructor() {
    this.root = Selector(".p-meta-location-dialog", { timeout: 15000 });
    this.latitude = this.root.find('input[type="number"][max="90"]');
    this.longitude = this.root.find('input[type="number"][max="180"]');
    this.confirm = this.root.find(".action-confirm");
    this.cancel = this.root.find(".action-cancel");
  }
}
