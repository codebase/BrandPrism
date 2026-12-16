import { describe, expect, it } from "vitest";
import "../fixtures";
import routes from "app/routes";

describe("secondary route loading", () => {
  it("defers admin, cluster, services and settings until navigation", async () => {
    for (const name of ["admin", "cluster", "settings_services", "settings"]) {
      const route = routes.find((entry) => entry.name === name);
      expect(route.component).toBeTypeOf("function");
      expect((await route.component()).default).toBeTruthy();
    }
    expect(routes.find((entry) => entry.name === "settings_agents").component).toBe(routes.find((entry) => entry.name === "settings").component);
  }, 30000);
});
