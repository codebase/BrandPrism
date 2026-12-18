import { describe, expect, it } from "vitest";
import "../fixtures";
import routes from "app/routes";

describe("secondary route loading", () => {
  it("redirects retired service links without forwarding tokens or map queries", () => {
    for (const name of ["upgrade", "connect", "places", "places_view"]) {
      const route = routes.find((entry) => entry.name === name);
      expect(route.redirect).toEqual({ name: "home", query: {}, params: {}, hash: "" });
      expect(route.component).toBeUndefined();
    }
    expect(routes.find((entry) => entry.name === "places_browse").component).toBe(routes.find((entry) => entry.name === "browse").component);
    expect(routes.find((entry) => entry.name === "consent").component).toBeTypeOf("function");
  });

  it("defers admin, cluster, services and settings until navigation", async () => {
    for (const name of ["admin", "cluster", "settings_services", "settings"]) {
      const route = routes.find((entry) => entry.name === name);
      expect(route.component).toBeTypeOf("function");
      expect((await route.component()).default).toBeTruthy();
    }
    expect(routes.find((entry) => entry.name === "settings_agents").component).toBe(routes.find((entry) => entry.name === "settings").component);
  }, 30000);
});
