import { $gettext } from "common/gettext";

// Keep route names, sidebar labels and native library tags in sync.
export function brandSections() {
  return [
    { id: "logos", title: $gettext("Logos"), icon: "mdi-shape-outline", tag: "logo" },
    { id: "colors", title: $gettext("Colors"), icon: "mdi-palette-outline", tag: "palette" },
    { id: "fonts", title: $gettext("Fonts"), icon: "mdi-format-font", tag: "typography" },
    { id: "templates", title: $gettext("Templates"), icon: "mdi-view-dashboard-outline", tag: "template" },
    { id: "guidelines", title: $gettext("Guidelines"), icon: "mdi-book-open-page-variant-outline", tag: "guidelines" },
    { id: "kits", title: $gettext("Brand Kits"), icon: "mdi-package-variant-closed", tag: "brand-kit" },
    { id: "press", title: $gettext("Press Kits"), icon: "mdi-newspaper-variant-outline", tag: "press-kit" },
  ];
}
