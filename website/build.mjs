import { readdirSync, readFileSync as read, writeFileSync as write, mkdirSync, copyFileSync as copy, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { installationFiles } from "./installation.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicBuild = process.argv.includes("--public");
const output = resolve(root, publicBuild ? "build/brandprism-public" : "build/brandprism-site");
const canonical = "https://brandprism.app/";
const demo = "/library/browse?view=cards";
const brand = "/library/brand/";
const demoHost = publicBuild ? "" : "http://127.0.0.1:8787";
const base = publicBuild ? new URL(canonical) : process.env.SITE_URL ? new URL(process.env.SITE_URL) : null;
if (base) {
  assert(["https:", "http:"].includes(base.protocol) && !base.username && !base.password);
  if (!base.pathname.endsWith("/")) {
    base.pathname += "/";
  }
}
const html = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const source = file => read(resolve(root, "website/src", file), "utf8");
const asset = (src, dest) => copy(resolve(root, src), resolve(output, dest));
const assets = {
  "media/spectrum.webp": "website/media/spectrum.webp",
  "media/rails-motion.mp4": "website/media/rails-motion.mp4",
  "media/library.jpg": "website/media/browse.jpg",
  "media/library-mobile.jpg": "website/media/browse-mobile.jpg",
  "media/citrus-1.webp": "website/demo/art/citrus-1.webp",
  "media/citrus-2.webp": "website/demo/art/citrus-2.webp",
  "media/citrus-3.webp": "website/demo/art/citrus-3.webp",
  "media/spectrum-og.jpg": "design/spectrum-og.jpg",
  "media/logo.svg": "assets/static/icons/logo.svg",
  "LICENSE.txt": "LICENSE",
  "styles.css": "website/src/styles.css",
  "nav.js": "website/src/nav.js"
};
mkdirSync(resolve(output, "media"), { recursive: true });
for (const [dest, src] of Object.entries(assets)) {
  asset(src, dest);
}

const questions = [
  ["What is BrandPrism?", "BrandPrism is a self-hosted digital asset management (DAM) app built on PhotoPrism. Creative teams can find campaign images, compare variations and keep logos, templates and brand guidelines in one library."],
  ["What does self-hosted mean?", "You run the application on your own server and choose where to store the original files. The live demo uses a separate sample collection."],
  ["How do I find an image by color?", "Open the gallery and choose a color swatch. Add a keyword to narrow your search. Select the same swatch again to clear the color filter."],
  ["What’s in the BrandPrism brand kit?", "The Spectrum kit includes four logos, three editable SVG templates, usage guidelines and CSS for our colors and typefaces. Open Brand Kits in the demo to download the ZIP."],
  ["What can I try in the live demo?", "Browse 148 AI-generated images in 37 sets across six collections. Search 15 brand files, play a motion logo or download a kit. The read-only demo uses sample files."],
  ["How do I manage versions and approvals?", "Sign in to the self-hosted preview and open Managed Files. Version history is on by default. Administrators can change it in Settings under Content and see how much storage previous versions use. AI search, image generation and separate brand workspaces are planned."]
];
const answers = questions.map(([question, answer], i) =>
  "<details" + (i === 0 ? " open" : "") + "><summary>" + html(question) + "</summary><p>" + html(answer) + "</p></details>"
).join("\n");

function publicMetadata(name, title, description) {
  const install = name === "install";
  const url = install ? canonical + "install" : canonical;
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite", "@id": canonical+"#website", url: canonical, name: "BrandPrism",
        description: questions[0][1], inLanguage: "en", about: { "@id": canonical+"#application" }
      },
      {
        "@type": "SoftwareApplication", "@id": canonical+"#application", name: "BrandPrism",
        description: questions[0][1], url: canonical, applicationCategory: "MultimediaApplication",
        operatingSystem: "Web browser", softwareVersion: "Developer preview",
        installUrl: canonical+"install", sameAs: "https://github.com/codebase/BrandPrism",
        image: canonical+"media/spectrum-og.jpg?v=wave", screenshot: canonical+"media/library.jpg?v=collections",
        featureList: ["Color filtering", "Keyword search", "Masonry view", "Grouped image variations", "File metadata", "Video playback", "Logo downloads", "Brand guidelines", "Editable SVG templates", "Brand and press kits"]
      },
      install ? {
        "@type": "TechArticle", "@id": url+"#guide", url, headline: title, description,
        isPartOf: { "@id": canonical+"#website" }, about: { "@id": canonical+"#application" },
        image: canonical+"media/spectrum-og.jpg?v=wave", inLanguage: "en"
      } : {
        "@type": "FAQPage", "@id": canonical+"#faq", isPartOf: { "@id": canonical+"#website" },
        mainEntity: questions.map(([name,text]) => ({ "@type":"Question", name, acceptedAnswer:{ "@type":"Answer", text }}))
      }
    ]
  };
  return [
    '<link rel="canonical" href="'+url+'">',
    '<link rel="help" type="text/plain" href="/llms.txt" title="Agent instructions">',
    '<meta property="og:url" content="'+url+'">',
    '<meta name="robots" content="index,follow,max-image-preview:large">',
    '<script type="application/ld+json">'+JSON.stringify(graph).replaceAll("<","\\u003c")+"</script>"
  ].join("\n");
}

// Public builds never read the project checklists.
function buildRoadmap() {
  const areas = [];
  for (const name of ["library", "workflows", "platform"]) {
    const file = resolve(root, "docs/brandprism/"+name+".md");
    let current, topic;
    for (const line of read(file, "utf8").split(/\r?\n/)) {
      const heading = line.match(/^## (\d+)\. (.+)$/);
      if (heading) {
        assert.equal(+heading[1], areas.length+1, "Check numbering in "+name);
        current = { number: +heading[1], title: heading[2], items: [] };
        topic = "";
        areas.push(current);
      } else if (line.startsWith("### ")) {
        topic = line.slice(4);
      } else if (line.startsWith("- [")) {
        const item = line.match(/^- \[([ x])\] (.+)$/);
        assert(item && current, "Invalid checklist entry in "+name+" "+line);
        const state = item[1] === "x" ? "verified" : "open";
        let evidence = false;
        const text = item[2].replace(/\[([^\]]+)\]\((\.\.\/\.\.\/[\w./-]+)\)/g, (_, title, path) => {
          assert(existsSync(resolve(dirname(file), path)), "Missing evidence "+path);
          evidence = true;
          return title;
        }).replaceAll("**", "");
        assert(state === "open" || evidence, "Link evidence before marking complete: "+line);
        current.items.push({ text, state, topic });
      }
    }
  }
  assert.equal(areas.length, 38);
  const sections = areas.map(({number, title, items}) => {
    assert(items.length, "Missing items for "+title);
    const entries = items.map(({state, topic, text}) =>
      '<li data-state="'+state+'" data-topic="'+html(topic)+'"><span>'+ (state==="verified"?"Verified":"Open") +"</span><div>"+html(text)+"</div></li>"
    ).join("\n");
    return '<details class="feature" id="area-'+number+'"><summary><span>'+String(number).padStart(2,"0")+"</span><b>"+html(title)+"</b><small>"+items.length+" items</small></summary><ul>"+entries+"</ul></details>";
  }).join("\n");

  const all = areas.flatMap(area => area.items);
  console.log(areas.length+" areas, "+all.length+" checklist entries and "+all.filter(item => item.state === "verified").length+" verified items.");
  return sections;
}

const pages = [
  ["index","BrandPrism · Self-Hosted Digital Asset Management","Find campaign photos, compare variations and explore brand kits in the demo. The self-hosted BrandPrism preview adds version history, approvals and expiring links."]
];
let sections = "";
if (publicBuild) {
  pages.push(["install","Install BrandPrism · Self-hosted digital asset management","Start a private BrandPrism library with Docker Compose on macOS, Windows or Linux. Get the agent skill and connect your local agent over MCP."]);
  write(resolve(output, "robots.txt"), "User-agent: *\nAllow: /\nDisallow: /library/\nDisallow: /api/\n\nSitemap: "+canonical+"sitemap.xml\n");
  const urls = [canonical, canonical + "install"].map(url => "<url><loc>"+url+"</loc></url>");
  write(resolve(output, "sitemap.xml"), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.join("")+"</urlset>\n");
} else {
  sections = buildRoadmap();
  asset("website/src/roadmap.js", "roadmap.js");
  pages.push(
    ["roadmap","Roadmap · BrandPrism","Browse 38 feature areas and see which capabilities have been verified in the developer preview."],
    ["start","Get started · BrandPrism","Build BrandPrism with Docker Compose and try a local sample library."]
  );
}

for (const [name, title, description] of pages) {
  const content = source(name+".html").replace("{{SECTIONS}}", () => sections).replace("{{QUESTIONS}}", () => answers);
  const page = source("layout.html")
    .replace(/{{PUBLIC}}([\s\S]*?){{\/PUBLIC}}/g, publicBuild ? "$1" : "")
    .replace(/{{INTERNAL}}([\s\S]*?){{\/INTERNAL}}/g, publicBuild ? "" : "$1")
    .replaceAll("{{TITLE}}", html(title)).replaceAll("{{DESCRIPTION}}", html(description))
    .replaceAll("{{BASE}}", base ? html(new URL(".", base).href) : "")
    .replace("{{SEO}}", publicBuild ? publicMetadata(name, title, description) : '<meta name="robots" content="noindex,nofollow">')
    .replace("{{CURRENT_INSTALL}}", name === "install" ? ' aria-current="page"' : "")
    .replaceAll("{{HOME}}", publicBuild ? "/" : "index.html")
    .replace("{{CONTENT}}", () => content)
    .replaceAll("{{INSTALL}}", publicBuild ? "/install" : "start.html")
    .replaceAll("{{DEMO}}", demoHost + demo)
    .replaceAll("{{MASONRY}}", demoHost + "/library/browse?view=masonry")
    .replaceAll("{{BRAND}}", demoHost + brand);
  assert(!page.includes("{{"), "Missing template variable");
  if (publicBuild) {
    assert(!/roadmap\.html|start\.html|localhost|private repository/i.test(page), "Private reference in public site");
  }
  write(resolve(output, name+".html"), page);
}
// The Worker also serves release artifacts assembled separately from the marketing pages.
const workerRoutes = [
  "/source.tar.gz", "/install", "/llms.txt", "/compose.yaml", "/install.sh", "/install.ps1", "/SKILL.md", "/brandprism-skill.zip", "/SHA256SUMS",
  demo.split("?")[0], ...["logos", "colors", "kits"].map(section => brand + section)
];
for (const [name] of pages) {
  for (const [,ref] of read(resolve(output, name+".html"),"utf8").matchAll(/(?:src|srcset|href)="([^"]+)"/g)) {
    const local = ref.split("#")[0].split("?")[0];
    if (local && local !== "/" && !workerRoutes.includes(local) && !local.startsWith("http")) {
      assert(existsSync(resolve(output,local)), "Broken link "+ref);
    }
  }
}

if (publicBuild) {
  const files = readdirSync(output, { recursive: true }).map(path => path.replaceAll("\\", "/"));
  assert.deepEqual(files.sort(), [...Object.keys(assets), "index.html", "install.html", "media", "sitemap.xml", "robots.txt"].sort(), "Unexpected files in public output");
  installationFiles(output);
}
console.log("Built "+output);
