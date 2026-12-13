import { logos, templates } from "common/brand-art";
import { kitFiles } from "common/brand-kit";
import { $gettext } from "common/gettext";
import { brandSections } from "options/brand";

// The catalog indexes the same public files as the brand pages. ZIP bytes are
// generated only on demand and never include private library assets.
export function libraryFiles(demo = false) {
  const kit = kitFiles("kits");
  const press = kitFiles("press");
  const sections = brandSections();

  function file(id, title, filename, section, keywords, extra) {
    const group = sections.find((entry) => entry.id === section);
    const format = filename.split(".").pop().toUpperCase();
    return { id, title, filename, section, sectionTitle: group.title, format, keywords, ...extra };
  }

  function artwork(item, section) {
    const { id, title, background, width, height, description } = item;
    const filename = "BrandPrism-" + id + ".svg";
    return file(id, $gettext(title), filename, section, "vector editable " + description, {
      background, width, height, svg: kit[filename],
      preview: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(kit[filename]),
    });
  }

  const marks = logos.map((item) => artwork(item, "logos"));
  const designs = templates.map((item) => artwork(item, "templates"));
  const files = [
    marks[0],
    file("guidelines", $gettext("Guidelines"), "Guidelines.txt", "guidelines", "usage rules identity", { text: kit["Guidelines.txt"] }),
    designs[0],
    file("press", $gettext("Press kit"), "BrandPrism-press.zip", "press", "archive media", { contents: Object.keys(press) }),
    ...marks.slice(1),
    ...designs.slice(1),
    file("css", $gettext("Design tokens"), "BrandPrism.css", "colors", "palette fonts typography styles", { text: kit["BrandPrism.css"] }),
    file("about", $gettext("About BrandPrism"), "About BrandPrism.txt", "press", "description summary copy", { text: press["About BrandPrism.txt"] }),
    file("kits", $gettext("Brand kit"), "BrandPrism-kits.zip", "kits", "archive spectrum", { contents: Object.keys(kit) }),
  ];

  if (demo) {
    files.splice(2, 0, file("motion", $gettext("Rails in motion"), "BrandPrism-Rails.mp4", "press", "video animation logo bumper motion graphics film", {
      video: "/media/rails-motion.mp4", width: 1280, height: 720,
    }));
    files.push(
      file("library", $gettext("Product screenshot"), "BrandPrism-Library.jpg", "press", "app jpeg", {
        preview: "/media/library.jpg", width: 1360, height: 892,
      }),
      file("spectrum", $gettext("Social image"), "BrandPrism-Spectrum.jpg", "press", "social media og open graph jpeg", {
        preview: "/media/spectrum-og.jpg", width: 1200, height: 630,
      })
    );
  }
  return files;
}

export function matchLibraryFiles(files, query) {
  const search = (query || "").trim().toLowerCase();
  if (!search) {
    return files;
  }
  const terms = search.split(/\s+/);
  return files.filter(({ title, filename, section, sectionTitle, keywords }) => {
    const index = ["BrandPrism", title, filename, section, sectionTitle, keywords].join(" ").toLowerCase();
    return terms.every((term) => index.includes(term));
  });
}
