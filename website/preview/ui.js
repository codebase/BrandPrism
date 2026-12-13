const $ = (q) => document.querySelector(q);
const paths = {
  picture: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2z M3 16l5-5 5 5 3-3 5 5 M15 8h.01",
  archive: "M3 4h18v5H3z M5 9v11h14V9 M10 13h4",
  document: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z M14 3v5h5 M9 12h6 M9 16h5",
  markdown: "M2 5h20v14H2z M5 15V9l3 3 3-3v6 M16.5 9v6 M14 12.5l2.5 2.5 2.5-2.5",
  code: "M7 7l-5 5 5 5m10-10 5 5-5 5 M14 4l-4 16",
  press: "M6 4h15v14q0 2-2 2H5q-2 0-2-2V9h3z M6 9v9q0 2-1 2 M9 8h4v4H9z M16 8h2m-2 4h2m-9 4h9",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 1.5",
  star: "M12 2.5l3.1 6.2 6.8 1-5 4.8 1.2 6.9-6.1-3.3-6.1 3.3 1.2-6.9-5-4.8 6.8-1z",
  share: "M12 15V2m-4 4 4-4 4 4M7 9H5q-2 0-2 2v8q0 2 2 2h14q2 0 2-2v-8q0-2-2-2h-2",
  folder: "M2 6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z M2 10h20",
  logo: "M7 3 2 12h10z M13 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M5 15h7v6H5z M17 14l4 4-4 4-4-4z",
  colors: "M12 3a9 9 0 1 0 0 18c3 0 1-4 3-5 2-1 6 1 6-4 0-5-4-9-9-9 M7 12h.5m1-4H9m4-1h.5m3 3h.5",
  type: "M2 5h12 M8 5v15m-4 0h8 M13 10h9m-4.5 0v10",
  template: "M3 3h18v18H3zM3 10h18M10 10v11",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  kit: "M12 2 2.5 7 12 12l9.5-5z M2.5 7v10l9.5 5 9.5-5V7 M12 12v10M7 5l10 4.5",
  checkcircle: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  sliders: "M3 7h4m4 0h10m-18 10h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9.5 9a2.5 2.5 0 1 1 3.5 2.3q-1 .4-1 2 M12 16.5v.1",
  chevron: "M14 6l-6 6 6 6",
  right: "M10 6l6 6-6 6",
  down: "M5.5 8.75 12 15.25l6.5-6.5",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5",
  keyboard:
    "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8",
  plus: "M5 12h14M12 5v14",
  x: "M6 6l12 12M18 6 6 18",
  check: "M5 12l5 5L20 6",
  filter: "M3 6h18M6 12h12m-9 6h6",
  sort: "M3 5h12M3 11h8M3 17h4M18 9v12m-4-4 4 4 4-4",
  panel: "M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2 M15 3v18",
  masonry: "M3 3h7v11H3zM3 18h7v3H3zM14 3h7v4h-7zM14 11h7v10h-7z",
  mosaic:
    "M3 3h4v4H3zM10 3h4v4h-4zM17 3h4v4h-4zM3 10h4v4H3zM10 10h4v4h-4zM17 10h4v4h-4zM3 17h4v4H3zM10 17h4v4h-4zM17 17h4v4h-4z",
  list: "M4 5h1m4 0h12M4 12h1m4 0h12M4 19h1m4 0h12",
  layers: "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  play: "M6 3v18l15-9z",
  sound: "M11 4 5 9H2v6h3l6 5z M15 8a6 6 0 0 1 0 8 M18 5a10 10 0 0 1 0 14",
  silent: "M11 4 5 9H2v6h3l6 5z M16 9l6 6m0-6-6 6",
  expand: "M4 9V4h5M15 4h5v5M4 15v5h5M15 20h5v-5",
};
const icon = (k) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const btn = (act, name, label, cl = "icon") =>
  `<button class="${cl}" data-action="${act}" aria-label="${esc(label)}" title="${esc(label)}">${icon(name)}</button>`;
const action = (act, txt, extra = "", im = "") =>
  `<button class="action ${extra}" data-action="${act}">${im ? icon(im) : ""}${esc(txt)}</button>`;
const drawerViewport = matchMedia("(width < 960px)");
const mobile = () => drawerViewport.matches;
document.querySelectorAll("[data-i]").forEach((e) => (e.innerHTML = icon(e.dataset.i)));
const app = $("#app"),
  sidebar = $("#sidebar"),
  menuButton = $(".mobile-logo"),
  sidebarButton = $("#sidebar .glass");
menuButton.innerHTML = sidebarButton.innerHTML;

// syncSidebar keeps the temporary drawer separate from the desktop rail preference.
function syncSidebar(open = false) {
  const temporary = mobile();
  const expanded = temporary ? open : !app.classList.contains("mini");
  const restoreFocus = app.classList.contains("open") || sidebar.contains(document.activeElement);
  app.classList.toggle("open", temporary && open);
  sidebarButton.setAttribute("aria-expanded", String(expanded));
  menuButton.setAttribute("aria-expanded", String(temporary && open));
  sidebarButton.title = temporary ? "Close sidebar" : expanded ? "Collapse sidebar" : "Expand sidebar";
  sidebarButton.setAttribute("aria-label", sidebarButton.title);
  sidebar.inert = temporary && !open;
  $("main").inert = temporary && open;
  if (temporary && open) sidebarButton.focus({ preventScroll: true });
  else if (temporary && restoreFocus) menuButton.focus({ preventScroll: true });
}
const S = {
  page: "All Assets",
  id: "citrus",
  mode: "masonry",
  open: !mobile(),
  tab: "Details",
  sub: false,
  approved: false,
  type: "All",
  collection: "",
  color: "",
  sort: "Featured",
  favorites: new Set(["listening", "wordmark"]),
  chosen: new Set(),
  recent: ["citrus", "listening", "wordmark", "soundstage"],
  v: {},
  shared: [],
  trash: new Set(),
  scale: 1,
};
// Keep the inspector docked preference without opening a blocking sheet on resize.
let dockedInspector;
drawerViewport.addEventListener("change", () => {
  syncSidebar();
  if (mobile()) {
    dockedInspector = S.open;
    S.open = false;
  } else if (!S.open) {
    S.open = dockedInspector ?? false;
  }
  inspect();
  library();
});
syncSidebar();
const dialog = $("#modal"),
  grid = $("#results"),
  find = (id) => assets.find((a) => a.id === id),
  current = () => find(S.id),
  variant = (a) => S.v[a.id] || 0,
  file = (a) => a.files[variant(a)];
const key = (a) => a.id + ":" + variant(a);
const pair = (k) => {
  let [id, n] = k.split(":");
  return { a: find(id), n: +n, f: find(id).files[+n] };
};
const extension = (f) => f.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() || "FILE";
const size = (f) => byteLabel(f.bytes);
for (const a of assets) {
  a.files.slice(1).forEach((f) => (f.status = a.status === "Approved" ? "Approved" : "Draft"));
  a.rights =
    a.type === "Logo" ? "Keep the original proportions and clear space." : "Web, print and retail campaigns worldwide.";
}
function managedRecord(a, n) {
  const f = a.files[n];
  const status = f.status || a.status;
  return {
    ApprovalState: status === "In review" ? "in_review" : status.toLowerCase(),
    ExpiresAt: a.expires,
    VersionUID: a.id + ":" + n + ":" + versionOf(a, n),
    CanDownload: !S.trash.has(a.id),
  };
}
const displayed = (a, n = variant(a)) => {
  const record = managedRecord(a, n);
  return {
    ...a,
    status: expired(record)
      ? "Expired"
      : record.ApprovalState === "in_review"
        ? "In review"
        : assetStates()[record.ApprovalState],
  };
};
const shade = (a) =>
  a.status === "Approved"
    ? ""
    : ["Rejected", "Expired"].includes(a.status)
      ? "expired"
      : a.status === "Draft"
        ? "draft"
        : "review";
const badge = (a) => `<span class="pill ${shade(a)}">${esc(a.status)}</span>`;
const permitted = (a, n) => eligibleForKit([managedRecord(a, n)]);
const pm = (a) => permitted(a, variant(a));
const pending = (a) => a.files.some((_, i) => displayed(a, i).status === "In review");
const inCollection = (a, c) => a.collection === c || a.added?.includes(c);
const members = (c) => assets.filter((a) => inCollection(a, c) && !S.trash.has(a.id));
const navs = [
  ["All Assets", "grid"],
  ["Recent", "clock"],
  ["Favorites", "star"],
  ["Shared", "share"],
  ["Collections", "folder"],
  null,
  ["Logos", "logo"],
  ["Colors", "colors"],
  ["Typography", "type"],
  ["Templates", "template"],
  ["Guidelines", "book"],
  ["Brand Kits", "kit"],
  ["Press", "press"],
  null,
  ["Pending Review", "checkcircle"],
  ["Trash", "trash"],
];
const collections = [...new Set(assets.map((a) => a.collection))].filter((v) => v !== "Brand kit");
const colors = {
  red: "#ff334f",
  orange: "#ff8b05",
  yellow: "#ffd02a",
  green: "#26cc6d",
  teal: "#00cbbc",
  blue: "#0988f8",
  pink: "#fc70ac",
  brown: "#a87c6a",
  white: "#fff",
  grey: "#acb1b7",
  black: "#222328",
};
// hasPoster distinguishes static covers from local videos with a single blob URL.
function hasPoster(a, f = file(a)) {
  return a.type === "Video" && f.thumb && f.thumb !== f.src;
}
function cover(a) {
  if (!a) return icon("folder");
  if (!isImage(a) && !hasPoster(a)) return icon(a.type === "Video" ? "play" : a.type === "Archive" ? "kit" : "book");
  return `<img loading="lazy" src="${file(a).thumb || file(a).src}" alt="">`;
}
function nav() {
  $("#nav").innerHTML = navs
    .map((entry) => {
      if (!entry) return "<hr>";
      const [name, i] = entry,
        group = name === "Collections",
        active = S.page === name;
      const total = name === "Pending Review" ? assets.filter((a) => pending(a) && !S.trash.has(a.id)).length : 0;
      const num = total ? `<span class="badge">${total}</span>` : "";
      const row = `<button class="row ${active ? "active" : ""}" data-action="page:${name}" title="${name}" ${active ? 'aria-current="page"' : ""}>${icon(i)}<span>${name}</span>${num}</button>`;
      if (!group) return row;
      const children = collections
        .map((c, index) => {
          const selected = S.page === c;
          return `<button data-action="collection:${index}" class="row ${selected ? "active" : ""}" title="${esc(c)}" ${selected ? 'aria-current="page"' : ""}>
          ${cover(members(c)[0])}<span>${esc(c)}</span>
        </button>`;
        })
        .join("");
      return `<div class="collection-nav">${row}
        <button class="branch-toggle" data-action="toggle-collections" aria-label="Toggle collections" aria-controls="collection-nav" aria-expanded="${S.sub}">${icon("down")}</button>
      </div>
      <div id="collection-nav" class="subnav" ${S.sub ? "" : "hidden"}>${children}</div>`;
    })
    .join("");
}
$(".foot").insertAdjacentHTML(
  "afterbegin",
  `<button class="row" title="Settings" data-action="settings">${icon("sliders")}<span>Settings</span></button>`,
);
function matches(a, query) {
  const text = [
    a.title,
    a.desc,
    a.tags,
    a.collection,
    ...(a.added || []),
    a.type,
    displayed(a).status,
    a.colors,
    ...a.files.map((f) => f.name),
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((q) =>
      text.includes(
        ["logos", "templates", "videos", "images", "documents", "archives"].includes(q) ? q.slice(0, -1) : q,
      ),
    );
}
function preferApproved() {
  for (const a of assets)
    if (!pm(a)) {
      const idx = a.files.findIndex((_, n) => permitted(a, n));
      if (idx >= 0) S.v[a.id] = idx;
    }
}
function items() {
  const pages = {
    Favorites: (a) => S.favorites.has(a.id),
    Recent: (a) => S.recent.includes(a.id),
    Shared: (a) => S.shared.some((set) => set.keys.some((k) => pair(k).a.id === a.id)),
    Logos: (a) => a.type === "Logo",
    Templates: (a) => a.type === "Template",
    "Brand Kits": (a) => a.collection === "Brand kit" && a.section !== "press",
    Press: (a) => a.section === "press",
    Guidelines: (a) => ["guidelines", "wordmark", "presentation", "rails", "launch"].includes(a.id),
    Typography: (a) => a.type === "Template" || a.id === "css",
    Colors: (a) => a.id === "css" || a.type === "Template",
    "Pending Review": pending,
  };
  const ls = assets.filter(
    (a) =>
      S.trash.has(a.id) === (S.page === "Trash") &&
      (collections.includes(S.page) ? inCollection(a, S.page) : !pages[S.page] || pages[S.page](a)) &&
      (!S.approved || pm(a)) &&
      (S.type === "All" || a.type === S.type || (S.type === "Files" && ["Document", "Archive"].includes(a.type))) &&
      (!S.collection || inCollection(a, S.collection)) &&
      (!S.color || a.colors.split(" ").includes(S.color)) &&
      matches(a, $("#q").value),
  );
  if (S.page === "Recent") ls.sort((a, b) => S.recent.indexOf(a.id) - S.recent.indexOf(b.id));
  if (S.sort === "Name") ls.sort((a, b) => a.title.localeCompare(b.title));
  if (S.sort === "Oldest") ls.reverse();
  if (S.sort === "Largest") ls.sort((a, b) => file(b).bytes - file(a).bytes);
  return ls;
}
// media attaches a public video source only when the viewer opens.
function media(a, f = file(a), full = false) {
  if (a.type === "Video") {
    if (full) {
      const poster = hasPoster(a, f) ? ` poster="${f.thumb}"` : "";
      return `<video src="${f.src}"${poster} aria-label="${esc(a.title)}" controls controlslist="nodownload" playsinline autoplay muted autofocus></video>`;
    }
    if (!hasPoster(a, f)) return `<video src="${f.src}" muted preload="metadata" playsinline></video>`;
  } else if (!isImage(a)) return full ? fileReader(f) : fileInlay(f);
  return `<img src="${full ? f.src : f.thumb || f.src}" alt="${esc(a.title)}" draggable="false" loading="${full ? "eager" : "lazy"}" decoding="async">`;
}
// timecode rounds the clip length to the nearest whole second.
function timecode(duration) {
  if (!duration) return "";
  const seconds = Math.round(duration);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
// playBadge shows the same duration on the card and inspector preview.
function playBadge(f) {
  return `<span class="timecode">${icon("play")}${timecode(f.duration)}</span>`;
}
function tile(a, ratio) {
  const status = displayed(a),
    f = file(a),
    isList = S.mode === "list",
    picked = S.chosen.has(key(a));
  const large = a.id === "rails";
  const control =
    a.files.length > 1
      ? `<button class="stack" data-action="stack:${a.id}" aria-label="Compare ${a.files.length} variations">${icon("layers")}${a.files.length}</button>`
      : a.type === "Video"
        ? `<button class="play" data-action="full:${a.id}" aria-label="Play ${esc(a.title)} ${timecode(f.duration)}">${playBadge(f)}</button>`
        : "";
  return `<article class="tile ${S.open && S.id === a.id ? "current" : ""} ${picked ? "picked" : ""}" tabindex="0" aria-label="${esc(a.title)}, ${extension(f)}, ${status.status}" data-asset="${a.id}">
 <div class="photo ${a.type === "Logo" ? "logo" : ""} ${large ? "big" : ""}" style="${ratio ? "aspect-ratio:" + ratio + ";" : ""}${a.bg ? "background:" + a.bg : ""}">
 ${media(a)}
 ${btn("pick:" + a.id, "check", picked ? "Remove from selection" : "Select " + a.title, "pick")}
 ${control}
 ${pm(a) ? btn("direct:" + a.id, "download", "Download " + a.title, "tile-download") : ""}
 </div>
 <div class="caption"><b>${esc(a.title)}</b><span class="dot ${shade(status)}" title="${status.status}"></span><small>${extension(f)} &nbsp;·&nbsp; ${f.w ? f.w + " × " + f.h : size(f)}</small></div>
 ${isList ? `<span class="datum">${size(f)}</span><span class="date">${esc(f.date || a.date)}</span><span>${badge(status)}</span>` : ""}</article>`;
}
// columnCount avoids rebuilding every asset on each frame of a sidebar transition.
function columnCount(width) {
  return Math.max(2, Math.round(width / ((S.mode === "mosaic" ? 150 : 245) * S.scale)));
}
let renderedColumns = 0;
function library() {
  const ls = items(),
    w = grid.clientWidth;
  const cols = columnCount(w);
  renderedColumns = cols;
  $("#title").textContent = S.page;
  $("#amount").textContent = ls.length;
  $("#modes").innerHTML = [
    ["grid", "Cards"],
    ["list", "List"],
    ["mosaic", "Mosaic"],
    ["masonry", "Masonry"],
  ]
    .map(([k, label]) => btn("mode:" + k, k, label, "seg " + (S.mode === k ? "active" : "")))
    .join("");
  $("#panel-toggle").ariaPressed = String(S.open && ls.length > 0);
  $("#colors").innerHTML = Object.entries(colors)
    .map(
      ([name, color]) =>
        `<button class="swatch ${S.color === name ? "on" : ""}" style="--color:${color}" data-action="color:${name}" title="${name}" aria-label="${name}" aria-pressed="${name === S.color}"></button>`,
    )
    .join("");
  $("#approved").classList.toggle("on", S.approved);
  $("#approved").ariaPressed = String(S.approved);
  $("#chips").innerHTML = [
    ["type", S.type === "All" ? "" : S.type === "Files" ? "Documents & archives" : S.type],
    ["collection", S.collection],
    ["color", S.color],
    ["sort", S.sort === "Featured" ? "" : S.sort],
  ]
    .map(([k, v]) =>
      v ? `<button class="chip on" data-action="clear:${k}"><span>${esc(v)}</span> ${icon("x")}</button>` : "",
    )
    .join("");
  $("#breadcrumb").innerHTML = collections.includes(S.page)
    ? '<button data-action="page:Collections">Collections</button>' + icon("right")
    : "";
  const kit = $("#kit");
  kit.innerHTML =
    S.page === "Colors"
      ? `<h3>Brand palette</h3><p>Choose a swatch to copy its hex value.</p><div class="palette">${palette.map((p, i) => `<button data-action="copy:${i}"><span style="background:${p.hex}"></span>${p.name}<small>${p.hex}</small></button>`).join("")}</div>`
      : S.page === "Typography"
        ? fonts
            .map(
              (f) =>
                `<div class="specimen" style="font-family:${esc(f.stack)}"><strong>Aa</strong><div><h3>${esc(f.name)}</h3><p>BrandPrism · The quick brown fox jumps over the lazy dog.</p></div></div>`,
            )
            .join("")
        : S.page === "Guidelines"
          ? guidelines
              .map(
                (g) =>
                  `<details class="guide"><summary>${esc(g.title)}${icon("down")}</summary><p>${esc(g.text)}</p></details>`,
              )
              .join("")
          : ["Brand Kits", "Press"].includes(S.page)
            ? `<div class="between"><p>${S.page === "Press" ? "Logos, copy, screenshots and motion" : "BrandPrism identity and templates"}</p>${action("kit", "Download kit", "outline", "download")}</div>`
            : S.page === "Shared"
              ? shareList()
              : "";
  if (S.page === "Collections") {
    grid.className = "album-list";
    grid.style.gridTemplateColumns = "";
    const filtered = collections
      .map((c, i) => ({ c, i, list: members(c).filter((a) => ls.includes(a)) }))
      .filter((x) => x.list.length);
    $("#amount").textContent = filtered.length;
    grid.innerHTML =
      filtered
        .map(
          ({ c, i, list }) =>
            `<button class="album" data-action="collection:${i}"><span class="album-images">${list
              .slice(0, 3)
              .map((a) => "<span>" + cover(a) + "</span>")
              .join(
                "",
              )}</span><b>${esc(c)}</b><small>${list.length} ${list.length === 1 ? "asset" : "assets"}</small></button>`,
        )
        .join("") || '<div class="empty">No matching collections</div>';
    return;
  }
  grid.className = S.mode + (S.chosen.size ? " selecting" : "");
  grid.style.gridTemplateColumns = `repeat(${cols},minmax(0,1fr))`;
  if (!ls.length) {
    grid.innerHTML = `<div class="empty"><h2>${S.page === "Shared" ? "Nothing shared yet" : S.page === "Trash" ? "Trash is empty" : "No matching assets"}</h2><p>${S.page === "Shared" ? "Select approved assets and choose Share to try the recipient view." : "Browse all assets or change your filters."}</p>${action("page:All Assets", "All assets", "outline")}</div>`;
    return;
  }
  if (S.mode === "masonry") {
    const values = Array(cols).fill(0),
      columns = values.map(() => []);
    for (const a of ls) {
      const j = values.indexOf(Math.min(...values)),
        f = file(a),
        r = a.type === "Logo" ? 1.56 : f.w / f.h || 1.35;
      values[j] += w / cols / r + 68;
      columns[j].push(tile(a, r));
    }
    grid.innerHTML = columns.map((col) => '<div class="col">' + col.join("") + "</div>").join("");
  } else grid.innerHTML = ls.map((a) => tile(a, S.mode === "grid" ? 1.23 : 0)).join("");
}
function toast(s) {
  $("#toast").textContent = s;
  $("#toast").classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $("#toast").classList.remove("show"), 2300);
}
function pick(k) {
  if (S.chosen.has(k)) S.chosen.delete(k);
  else S.chosen.add(k);
  tray();
  library();
  inspect();
}
function tray() {
  const n = S.chosen.size;
  $("#tray").innerHTML = n
    ? `<b>${n} selected</b>${btn("add", "folder", "Add to collection")}${action("batch", "Download", "", "download")}${action("send", "Share", "", "share")}${btn("cleartray", "x", "Clear selection")}`
    : "";
}
function inspect() {
  const a = current(),
    panel = $("#inspector");
  if (!S.open || !a || S.page === "Collections" || !items().includes(a)) {
    panel.innerHTML = "";
    return;
  }
  const f = file(a),
    n = variant(a),
    ok = pm(a),
    fav = S.favorites.has(a.id);

  const sizes = [
    ["File", f.name],
    ["Collection", a.collection],
    ["Format", extension(f)],
    ...(f.duration ? [["Duration", timecode(f.duration)]] : []),
    ...(f.w ? [["Dimensions", `${f.w} × ${f.h}`]] : []),
    ["File size", size(f)],
    ["Owner", a.local ? "You" : "Brand Studio"],
  ];
  const block = (head, content) => `<div class="detail-section"><h3>${head}</h3>${content}</div>`;
  const status = displayed(a);
  const compare =
    a.files.length > 1
      ? `<div class="detail-section"><div class="between"><h3>Variations</h3><button class="textlink" data-action="stack:${a.id}">Compare all ${icon("right")}</button></div><div class="strip">${a.files.map((v, i) => `<button title="Variation ${i + 1} · ${displayed(a, i).status}" aria-label="Variation ${i + 1}" class="${n === i ? "current" : ""}" data-action="variant:${i}"><img src="${v.thumb || v.src}" alt=""></button>`).join("")}</div></div>`
      : "";
  const why = S.trash.has(a.id)
    ? "Restore this item before use."
    : status.status === "Expired"
      ? "The license has expired."
      : "Approval required for distribution.";
  const rights = block(
    "Usage rights",
    `<p>${esc(a.rights || "No usage terms supplied.")}</p><p>${ok ? "" : why + " "}${a.expires ? (status.status === "Expired" ? "Expired " : "Valid through ") + esc(a.expires) : "No expiration"}</p>`,
  );
  const tags = a.tags
    .split(/[,\s]+/)
    .filter(Boolean)
    .slice(0, 7);
  const mainAction = S.trash.has(a.id)
    ? action("restore", "Restore", "primary")
    : ok
      ? a.type === "Logo"
        ? action("quick:source", "SVG", "dark", "download") +
          action("quick:png", "PNG", "outline", "download") +
          btn("download", "sliders", "Image size and format") +
          btn("share", "share", "Share logo")
        : action("download", "Download", "dark", "download") + action("share", "Share", "outline", "share")
      : action("full:" + a.id, "Preview", "outline", "expand") +
        (n && permitted(a, 0) ? action("variant:0", "Approved file", "primary") : "");
  panel.innerHTML = `<div class="between ins-head"><strong>Inspector</strong><div class="spacer"></div>${btn("favorite", "star", fav ? "Remove from favorites" : "Add to favorites", "icon " + (fav ? "fav" : ""))}${btn("full:" + a.id, "expand", "Full preview")}${btn("close", "x", "Close inspector")}</div>
 <button data-action="full:${a.id}" class="mobile-preview${["Document", "Archive"].includes(a.type) ? " file-preview" : ""}" style="background:${a.bg || "#f7f8fa"}" aria-label="${a.type === "Video" ? "Play " + esc(a.title) : "Full preview"}">${media(a, f)}${a.type === "Video" ? playBadge(f) : ""}</button>
 <h2 class="detail-title">${esc(a.title)}</h2><div class="detail-summary">${badge(status)}<span>v${versionOf(a)} &nbsp;·&nbsp; ${esc(f.date || a.date)}</span></div>
 <div class="actions">${mainAction}</div>
 ${lifecycleActions(a)}
 <div class="tabs">${["Details", "History"].map((t) => `<button class="${S.tab === t ? "active" : ""}" data-action="tab:${t}">${t}</button>`).join("")}</div>
 ${S.tab === "Details" ? compare + rights + block("File details", "<dl>" + sizes.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("") + "</dl>") + (a.desc ? block("Description", "<p>" + esc(a.desc) + "</p>") : "") + (tags.length ? block("Tags", `<div class="tagset">${tags.map((t) => `<button data-action="tag:${encodeURIComponent(t)}">${esc(t)}</button>`).join("")}</div>`) : "") + `<div class="detail-section between">${action("pick:" + a.id, S.chosen.has(key(a)) ? "Deselect file" : "Select file", "outline", "checkcircle")}${!S.trash.has(a.id) ? btn("trash", "trash", "Move to trash") : ""}</div>` : lifecycleHistory(a)}`;
  panel.scrollTop = 0;
}
function focusOn(a) {
  S.id = a.id;
  S.open = true;
  S.tab = "Details";
  S.recent = [a.id, ...S.recent.filter((x) => x !== a.id)];
  inspect();
  grid.querySelectorAll(".tile").forEach((el) => el.classList.toggle("current", el.dataset.asset === S.id));
}
function reset() {
  S.color = "";
  S.type = "All";
  S.collection = "";
  S.approved = false;
  S.sort = "Featured";
  $("#q").value = "";
}
function route(page) {
  S.page = page;
  S.tab = "Details";
  reset();
  if (page === "Pending Review")
    for (const a of assets.filter(pending))
      S.v[a.id] = a.files.findIndex((_, i) => displayed(a, i).status === "In review");
  $("#board").classList.toggle("albums", page === "Collections");
  syncSidebar();
  if (mobile() || page === "Collections") S.open = false;
  else if (S.fromAlbum) S.open = true;
  S.fromAlbum = page === "Collections";
  const a = items()[0];
  if (a) S.id = a.id;
  nav();
  inspect();
  library();
  $("#board").scrollTop = 0;
}
function filterItems() {
  const ls = items();
  if (S.open && !ls.some((a) => a.id === S.id) && ls.length) {
    S.id = ls[0].id;
    S.tab = "Details";
  }
  inspect();
  library();
  $("#board").scrollTop = 0;
}
let popup = "",
  delivery = [];
function show(k, title, body, foot = "", wide = "") {
  cancelExports();
  popup = k;
  dialog.className = wide;
  dialog.dataset.view = k;
  dialog.innerHTML = `<section><div class="between"><h2>${esc(title)}</h2>${btn("dismiss", "x", "Close")}</div>${body}${foot ? `<footer>${foot}</footer>` : ""}</section>`;
  dialog.setAttribute("aria-label", title);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function hide() {
  cancelExports();
  dialog.close();
  dialog.innerHTML = "";
  delete dialog.dataset.view;
  popup = "";
}
function choice(act, label, desc, im = "right") {
  return `<button class="choice" data-action="${act}"><div><b>${esc(label)}</b><span class="muted">${esc(desc)}</span></div>${icon(im)}</button>`;
}
// Keep keyboard navigation, type-ahead and touch pickers native.
function menuField(id, options, value, label) {
  const choices = options.map((option) => {
    const [key, text] = Array.isArray(option) ? option : [option, option];
    return `<option value="${esc(key)}"${key === value ? " selected" : ""}>${esc(text)}</option>`;
  });
  const accessibleName = label ? ` aria-label="${esc(label)}"` : "";
  // Customizable selects need an explicit text box to ellipsize the selected
  // value independently of the full, wrapping option in the open menu.
  const content =
    "HTMLSelectedContentElement" in window ? '<button type="button"><selectedcontent></selectedcontent></button>' : "";
  return `<span class="menu-field"><select id="${id}"${accessibleName}>${content}${choices.join("")}</select>${icon("down")}</span>`;
}
function selector(id, label, options, value) {
  return `<label class="field-row" for="${id}"><span>${esc(label)}</span>${menuField(id, options, value)}</label>`;
}
function thumbnailSize() {
  return selector(
    "density",
    "Thumbnails",
    ["Small", "Medium", "Large"],
    S.scale === 1 ? "Medium" : S.scale < 1 ? "Small" : "Large",
  );
}
function showFilters() {
  const kinds = [
    ["All", "All categories"],
    ["Image", "Images"],
    ["Video", "Videos"],
    ["Logo", "Logos"],
    ["Template", "Templates"],
    ["Files", "Documents & archives"],
    ["Document", "Documents"],
    ["Archive", "Archives"],
  ];
  const collectionField =
    S.page === "All Assets"
      ? selector(
          "collection-filter",
          "Collection",
          [["", "All collections"], ...collections, "Brand kit"],
          S.collection,
        )
      : "";
  show(
    "filters",
    "Filter library",
    selector("kind", "Category", kinds, S.type) +
      collectionField +
      thumbnailSize() +
      `<label class="field-row">Approved only<input role="switch" id="approvedCheck" type="checkbox" ${S.approved ? "checked" : ""}></label>`,
    action("reset", "Clear filters", "quiet") + action("apply", "Apply", "primary"),
  );
}
function showDisplaySettings() {
  const layouts = [
    ["grid", "Cards"],
    ["list", "List"],
    ["mosaic", "Mosaic"],
    ["masonry", "Masonry"],
  ];
  show(
    "settings",
    "Display settings",
    selector("layout", "Layout", layouts, S.mode) + thumbnailSize(),
    action("dismiss", "Cancel", "outline") + action("apply", "Apply", "primary"),
  );
}
function showSort() {
  const options = [
    ["Featured", "Featured"],
    ["Name", "Name, A to Z"],
    ["Oldest", "Oldest first"],
    ["Largest", "Largest first"],
  ];
  const rows = options.map(
    ([key, text]) =>
      `<button data-action="order:${key}" aria-pressed="${S.sort === key}">${text}${icon("check")}</button>`,
  );
  show("sort", "Sort by", `<div class="sort-options">${rows.join("")}</div>`);
  positionSort();
  dialog.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
}
function positionSort() {
  if (popup !== "sort") return;
  const anchor = $("#sort").getBoundingClientRect();
  dialog.style.setProperty("--sort-right", Math.max(12, innerWidth - anchor.right) + "px");
  dialog.style.setProperty("--sort-top", Math.min(anchor.bottom + 6, innerHeight - dialog.offsetHeight - 12) + "px");
}
window.addEventListener("resize", positionSort);
function compare(a) {
  S.id = a.id;
  show(
    "compare",
    a.title,
    `<p>Open a variation at full size. ${mobile() ? "Swipe to compare." : "Use the arrow keys to compare."}</p><div class="compare">${a.files.map((f, i) => `<button data-action="zoom:${i}">${media(a, f)}<span>${i + 1} · ${displayed(a, i).status}</span></button>`).join("")}</div>`,
    action("pickall", "Select all four", "outline"),
    "wide",
  );
}
// syncSound follows changes made through either the native player or the sound button.
function syncSound(video, button) {
  const on = !video.muted && video.volume > 0;
  button.ariaPressed = String(on);
  button.title = on ? "Mute" : "Unmute";
  button.innerHTML = icon(on ? "sound" : "silent");
}
function zoom(a, i) {
  S.id = a.id;
  S.v[a.id] = i;
  inspect();
  library();
  const group = a.files.length > 1;
  show(
    "full",
    `${a.title} ${group ? " · " + (i + 1) + " / " + a.files.length : ""}`,
    `<div class="frame" style="background:${a.bg || ""}">${media(a, file(a), true)}${group ? btn("prev", "chevron", "Previous", "icon prev") + btn("next", "right", "Next", "icon next") : ""}</div>`,
    (group ? action("stack:" + a.id, "Compare all") : "") +
      (file(a).audio ? btn("sound", "silent", "Sound") : "") +
      action("take", S.chosen.has(key(a)) ? "Deselect" : "Select file") +
      (pm(a)
        ? action("download", "Download", "primary", "download")
        : '<span class="muted" style="color:white">Internal only</span>'),
    "full",
  );
  const sound = dialog.querySelector('[data-action="sound"]');
  if (sound) {
    const video = dialog.querySelector("video");
    syncSound(video, sound);
    video.onvolumechange = () => syncSound(video, sound);
  }
}
function dismiss() {
  if (popup === "full" && current().files.length > 1) {
    compare(current());
    return;
  }
  hide();
  filterAfterPreview();
}

function filterAfterPreview() {
  if (S.open && !items().includes(current())) filterItems();
  else {
    inspect();
    library();
  }
}
function shareList() {
  return S.shared
    .map((set, i) => {
      const stale = set.keys.some((k, j) => {
        const { a, n } = pair(k);
        return !permitted(a, n) || versionOf(a, n) !== set.versions[j];
      });
      return `<div class="shared-set"><div><b>${esc(pair(set.keys[0]).a.title)}${set.keys.length > 1 ? " + " + (set.keys.length - 1) : ""}</b>
 <p>${stale ? "Files changed · Create a new preview" : esc(set.access) + " · " + esc(set.expiry)}</p></div>
 ${stale ? "" : action("revisit:" + i, "Preview", "outline")}${action("revoke:" + i, "Revoke")}</div>`;
    })
    .join("");
}
function rememberPreview() {
  const set = {
    keys: delivery.slice(),
    versions: delivery.map((k) => {
      const { a, n } = pair(k);
      return versionOf(a, n);
    }),
    access: S.access,
    expiry: S.expiry,
  };
  if (!S.shared.some((other) => JSON.stringify(other) === JSON.stringify(set))) S.shared.unshift(set);
  library();
}
function deliver(keys, sharing = false, preview = false) {
  delivery = keys;
  const list = keys.map(pair);
  const bad = list.filter(({ a, n }) => !permitted(a, n));
  const rows = list
    .map(
      ({ a, n, f }, i) =>
        `<div class="itemrow">${!isImage(a) ? cover(a) : `<img class="mini" alt="" src="${f.thumb || f.src}" style="background:${a.bg || "#f7f7f8"};object-fit:${a.type === "Logo" ? "contain" : "cover"}">`}<div>${esc(f.name)}<br><small>${permitted(a, n) ? `Approved · v${versionOf(a, n)}` : "Restricted · Internal only"}</small></div>${!preview && keys.length > 1 ? btn("remove:" + i, "x", "Remove file") : ""}</div>`,
    )
    .join("");
  let text = bad.length
    ? "Remove restricted files to continue."
    : preview
      ? "Saved in Shared until you reload. No live link was created."
      : sharing
        ? "Preview what recipients can see. No link will be sent."
        : "Check the files before downloading.";
  show(
    preview ? "preview" : sharing ? "share" : "batch",
    preview ? "BrandPrism · Shared files" : sharing ? "Share selection" : "Download selection",
    `<p>${text}</p>${rows}` +
      (sharing && !bad.length && !preview
        ? selector("permission", "Access", ["View and download", "View only"]) +
          selector("expiration", "Expires in", ["24 hours", "7 days", "30 days"], "7 days")
        : "") +
      (preview ? `<p>${esc(S.access)} · Expires in ${esc(S.expiry)}</p>` : ""),
    bad.length
      ? action("dismiss", "Back")
      : preview
        ? action("back", "Back") +
          (S.access === "View only" ? "" : action("zip", keys.length === 1 ? "Download" : "Download ZIP", "primary"))
        : sharing
          ? action("preview", "Preview as recipient", "primary")
          : action("zip", keys.length === 1 ? "Download" : "Download ZIP", "primary"),
  );
}
function help() {
  show(
    "guide",
    "BrandPrism preview",
    `<p>Review sample assets, add your own files or try restoring a version. Uploads, edits and sharing previews stay in this tab. Reload to reset. Sample rights and approvals are illustrative.</p><p><a href="/brandprism-preview.zip" download>Download preview source</a> · <a href="/LICENSE.txt">AGPLv3</a></p>
${choice("page:Logos", "Get a logo", "Choose the primary wordmark and download a transparent PNG.")}
${choice("collection:0", "Open Tangerine Audio", "Select files using the checkboxes, then choose Share to preview delivery.")}
<label>Search <kbd>⌘ / Ctrl K</kbd></label><label>Full preview <kbd>Space</kbd></label><label>Compare variations <kbd>← →</kbd></label><label>Return to your place <kbd>Esc</kbd></label>`,
  );
}

const suggestions = $("#suggestions");
function closeSearch() {
  suggestions.hidden = true;
  $("#q").setAttribute("aria-expanded", "false");
}
function suggest() {
  const query = $("#q").value.trim();
  const choices = (query ? assets.filter((a) => matches(a, query)) : S.recent.map(find))
    .filter((a) => !S.trash.has(a.id))
    .slice(0, 5);
  const coll = collections.filter((c) => c.toLowerCase().includes(query.toLowerCase())).slice(0, 2);
  if (!choices.length && !coll.length) {
    closeSearch();
    return;
  }
  suggestions.innerHTML =
    (choices.length ? `<small>${query ? "Library matches" : "Recently viewed"}</small>` : "") +
    choices
      .map(
        (a) =>
          `<button data-action="jump:${a.id}"><span>${cover(a)}</span><b>${esc(a.title)}</b><small>${extension(file(a))}</small></button>`,
      )
      .join("") +
    (coll.length ? "<small>Collections</small>" : "") +
    coll
      .map(
        (c) => `<button data-action="collection:${collections.indexOf(c)}">${icon("folder")}<b>${esc(c)}</b></button>`,
      )
      .join("");
  suggestions.hidden = false;
  $("#q").setAttribute("aria-expanded", "true");
}
function adaptSearch() {
  $("#q").placeholder = innerWidth <= 600 ? "Search assets…" : "Search assets, tags and collections…";
}
adaptSearch();
window.addEventListener("resize", adaptSearch);
let swipeStart;
$("#inspector").addEventListener("pointerdown", (e) => {
  if (mobile() && e.target.closest(".ins-head") && !e.target.closest("button")) swipeStart = e.clientY;
});
$("#inspector").addEventListener("pointerup", (e) => {
  if (swipeStart != null && e.clientY - swipeStart > 45) run("close");
  swipeStart = null;
});
$("#inspector").addEventListener("pointercancel", () => (swipeStart = null));
$("#q").onfocus = suggest;
$("#q").oninput = () => {
  if (S.page !== "All Assets" && S.page !== "Trash") {
    const query = $("#q").value;
    route("All Assets");
    $("#q").value = query;
  }
  filterItems();
  if (!$("#q").value || !items().length) suggest();
  else closeSearch();
};
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".search")) closeSearch();
});
$(".search").addEventListener("focusout", (e) => {
  if (!e.currentTarget.contains(e.relatedTarget)) closeSearch();
});
$(".search").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !suggestions.hidden) {
    closeSearch();
    e.stopPropagation();
    e.preventDefault();
    return;
  }
  if (e.key === "Enter" && e.target === $("#q")) {
    closeSearch();
    $("#q").blur();
    return;
  }
  if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
  if (suggestions.hidden) suggest();
  if (suggestions.hidden) return;
  e.preventDefault();
  const list = [$("#q"), ...suggestions.querySelectorAll("button")];
  const next = (list.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
  list[next].focus();
});
async function run(code) {
  const [k, v] = code.split(":"),
    a = current();
  closeSearch();
  if (k.startsWith("life-")) {
    await lifecycleRun(k, v, a);
    return;
  }
  if (k === "repeat") repeatExport();
  if (k === "jump") {
    route("All Assets");
    focusOn(find(v));
    requestAnimationFrame(() => grid.querySelector('[data-asset="' + v + '"]')?.scrollIntoView({ block: "center" }));
  }
  if (k === "direct" && pm(find(v))) {
    S.id = v;
    S.tab = "Details";
    inspect();
    library();
    formats(find(v));
  }
  if (k === "revisit") {
    const set = S.shared[+v];
    S.access = set.access;
    S.expiry = set.expiry;
    deliver(set.keys, true, true);
  }
  if (k === "revoke") {
    S.shared.splice(+v, 1);
    filterItems();
    toast("Preview revoked");
  }
  if (k === "toggle-collections") {
    S.sub = !S.sub;
    $(".branch-toggle").setAttribute("aria-expanded", String(S.sub));
    $("#collection-nav").hidden = !S.sub;
  }
  if (k === "page") {
    if (v === "Collections") S.sub = true;
    hide();
    route(v);
  }
  if (k === "collection") {
    hide();
    S.sub = true;
    route(collections[+v]);
  }
  if (k === "toggle") {
    if (!mobile()) app.classList.toggle("mini");
    syncSidebar(!app.classList.contains("open"));
  }
  if (k === "panel" || k === "veil" || k === "close") {
    S.open = k === "panel" && !S.open;
    if (S.open && !items().includes(current())) {
      if (items().length) S.id = items()[0].id;
      else S.open = false;
    }
    inspect();
    library();
  }
  if (k === "tab") {
    S.tab = v;
    inspect();
  }
  if (k === "mode") {
    S.mode = v;
    library();
  }
  if (k === "favorite") {
    S.favorites.has(a.id) ? S.favorites.delete(a.id) : S.favorites.add(a.id);
    filterAfterPreview();
  }
  if (k === "color") {
    S.color = S.color === v ? "" : v;
    filterItems();
  }
  if (k === "approved") {
    S.approved = !S.approved;
    if (S.approved) preferApproved();
    filterItems();
  }
  if (k === "clear") {
    S[v] = v === "type" ? "All" : v === "sort" ? "Featured" : "";
    filterItems();
  }
  if (k === "tag") {
    route("All Assets");
    $("#q").value = decodeURIComponent(v);
    filterItems();
  }
  if (k === "sort") showSort();
  if (k === "order") {
    S.sort = v;
    hide();
    filterItems();
  }
  if (k === "filter") showFilters();
  if (k === "settings") {
    syncSidebar();
    showDisplaySettings();
  }
  if (k === "apply") {
    S.scale = { Small: 0.74, Medium: 1, Large: 1.35 }[$("#density").value];
    if (popup === "settings") {
      S.mode = $("#layout").value;
    } else {
      S.type = $("#kind").value;
      S.collection = $("#collection-filter")?.value || "";
      S.approved = $("#approvedCheck").checked;
      if (S.approved) preferApproved();
    }
    hide();
    filterItems();
  }
  if (k === "reset") {
    hide();
    S.color = S.collection = "";
    S.type = "All";
    S.approved = false;
    filterItems();
  }
  if (k === "pick") pick(key(find(v)));
  if (k === "pickall") {
    a.files.forEach((f, i) => S.chosen.add(a.id + ":" + i));
    hide();
    tray();
    library();
    inspect();
  }
  if (k === "cleartray") {
    S.chosen.clear();
    tray();
    library();
    inspect();
  }
  if (k === "stack") {
    compare(find(v));
    inspect();
  }
  if (k === "full") zoom(find(v), variant(find(v)));
  if (k === "sound") {
    const video = dialog.querySelector("video");
    video.muted = !video.muted && video.volume > 0;
    if (!video.volume) video.volume = 1;
  }
  if (k === "zoom") zoom(a, +v);
  if (k === "prev" || k === "next") zoom(a, (variant(a) + (k === "prev" ? -1 : 1) + a.files.length) % a.files.length);
  if (k === "take") {
    pick(key(a));
    dialog.querySelector('[data-action="take"]').textContent = S.chosen.has(key(a)) ? "Deselect" : "Select file";
  }
  if (k === "variant") {
    S.v[a.id] = +v;
    if (S.approved && !pm(a)) S.approved = false;
    inspect();
    library();
  }
  if (k === "dismiss") dismiss();
  if (k === "help") {
    syncSidebar();
    help();
  }
  if (k === "download" && pm(a)) formats(a);
  if (k === "preset") {
    exportState.idx = +v;
    planExports(true);
  }
  if (k === "cap") {
    $("#limit-val").value = parseFloat(v);
    $("#limit-unit").value = v.endsWith("MB") ? "1000000" : "1000";
    planExports(true);
  }
  if (k === "export-now") await saveReady();
  if (k === "quick" && pm(a)) await download([key(a)], v);
  if (k === "save") await download([key(a)], v);
  if (k === "kit") {
    const pack = find(S.page === "Press" ? "press" : "kits");
    if (pm(pack) && pack.type === "Archive") await download([key(pack)]);
    else toast("This kit is unavailable until it is approved and restored.");
  }
  if (k === "share") deliver([key(a)], true);
  if (
    k === "batch" &&
    [...S.chosen].every((x) => {
      const { a, n } = pair(x);
      return isImage(a) && permitted(a, n);
    })
  )
    exportDialog([...S.chosen]);
  else if (k === "send" || k === "batch") deliver([...S.chosen], k === "send");
  if (k === "preview") {
    S.access = $("#permission").value;
    S.expiry = $("#expiration").value;
    rememberPreview();
    deliver(delivery, true, true);
  }
  if (k === "back") {
    deliver(delivery, true);
    if ($("#permission")) {
      $("#permission").value = S.access;
      $("#expiration").value = S.expiry;
    }
  }
  if (k === "remove")
    deliver(
      delivery.filter((x, i) => i !== +v),
      popup === "share",
    );
  if (k === "zip") await download(delivery);
  if (k === "add")
    show(
      "add",
      "Add to collection",
      selector("destination", "Collection", collections) +
        '<label class="field-row" hidden for="newCol">Name<input id="newCol" type="text" maxlength="36" placeholder="Collection name"></label>' +
        '<button class="textlink new-collection" data-action="new-collection">' +
        icon("plus") +
        "New collection</button>",
      action("dismiss", "Cancel", "outline") + action("commit", "Add selection", "primary"),
    );
  if (k === "new-collection") {
    const create = !$("#destination").closest("label").hidden;
    $("#destination").closest("label").hidden = create;
    $("#newCol").closest("label").hidden = !create;
    $(".new-collection").innerHTML = create ? icon("folder") + "Choose existing" : icon("plus") + "New collection";
    $('[data-action="commit"]').textContent = create ? "Create and add" : "Add selection";
    $(create ? "#newCol" : "#destination").focus();
  }
  if (k === "commit") {
    const name = $("#newCol").closest("label").hidden ? $("#destination").value : $("#newCol").value.trim();
    if (
      !name ||
      navs.some((entry) => entry?.[0].toLowerCase() === name.toLowerCase()) ||
      name.toLowerCase() === "brand kit"
    ) {
      $("#newCol").setCustomValidity("Choose a distinct collection name.");
      $("#newCol").reportValidity();
      $("#newCol").oninput = (e) => e.target.setCustomValidity("");
      return;
    }
    if (!collections.includes(name)) collections.push(name);
    for (const item of S.chosen) {
      const { a } = pair(item);
      a.added ??= [];
      if (!inCollection(a, name)) a.added.push(name);
    }
    hide();
    S.sub = true;
    nav();
    library();
    toast("Added to " + name);
  }
  if (k === "trash" || k === "restore") {
    k === "trash" ? S.trash.add(a.id) : S.trash.delete(a.id);
    filterItems();
    nav();
    toast(k === "trash" ? "Moved to Trash" : "Restored");
  }
  if (k === "copy") {
    const h = palette[+v].hex;
    try {
      await navigator.clipboard.writeText(h);
      toast("Copied " + h);
    } catch {
      show("copy", "Brand color", `<p>${h}</p>`);
    }
  }
  if (k === "upload") $("#upload").click();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (b && !(b.classList.contains("play") && (e.metaKey || e.ctrlKey))) {
    run(b.dataset.action).catch((err) => {
      console.error(err);
      hide();
      toast("Could not complete that action.");
    });
    return;
  }
  if (e.target === dialog) {
    dismiss();
    return;
  }
  const card = e.target.closest("[data-asset]");
  if (!card) return;
  const a = find(card.dataset.asset);
  if (e.metaKey || e.ctrlKey) pick(key(a));
  else if (e.detail === 2) zoom(a, variant(a));
  else focusOn(a);
});

let swipeX;
dialog.addEventListener(
  "touchstart",
  (e) => {
    swipeX = e.target.closest(".frame img") && e.touches.length === 1 ? e.touches[0].clientX : null;
  },
  { passive: true },
);
dialog.addEventListener("touchend", (e) => {
  if (swipeX == null || popup !== "full" || current().files.length < 2) return;
  const dx = e.changedTouches[0].clientX - swipeX;
  if (Math.abs(dx) > 45) run(dx < 0 ? "next" : "prev");
  swipeX = null;
});
dialog.oncancel = (e) => {
  e.preventDefault();
  dismiss();
};
document.addEventListener("keydown", (e) => {
  if (dialog.open) {
    if (popup === "sort" && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const choices = Array.from(dialog.querySelectorAll(".sort-options button"));
      const i = choices.indexOf(document.activeElement);
      const next =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? choices.length - 1
            : (i + choices.length + (e.key === "ArrowDown" ? 1 : -1)) % choices.length;
      choices[next].focus();
    }
    if (popup === "add" && e.key === "Enter" && e.target.id === "newCol") {
      e.preventDefault();
      run("commit");
    }
    if (popup === "full" && current().files.length > 1 && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      run(e.key === "ArrowLeft" ? "prev" : "next");
    }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (mobile()) {
      syncSidebar();
      S.open = false;
      inspect();
    }
    $("#q").focus();
    $("#q").select();
    suggest();
    return;
  }
  if (app.classList.contains("open")) {
    if (e.key === "Escape") {
      e.preventDefault();
      syncSidebar();
    }
    return;
  }
  if (e.key === "Escape") {
    if ($("#q").value) {
      $("#q").value = "";
      filterItems();
    } else if (S.open) run("close");
    else run("cleartray");
  }
  if (e.target.closest("input,button,select") || S.page === "Collections") return;
  const card = e.target.closest("[data-asset]");
  if (card && e.key === "Enter") {
    focusOn(find(card.dataset.asset));
    return;
  }
  if (e.code === "Space" && items().length) {
    const a = card ? find(card.dataset.asset) : items().includes(current()) ? current() : items()[0];
    e.preventDefault();
    zoom(a, variant(a));
  }
});

$("#upload").onchange = (e) => ingest(e.target.files);
document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  ingest(e.dataTransfer.files);
};
new ResizeObserver(() => {
  if (columnCount(grid.clientWidth) !== renderedColumns) library();
}).observe(grid);
if (location.hash === "#files") {
  S.type = "Files";
  S.mode = "grid";
  S.open = false;
  S.id = "selects";
}
if (location.hash === "#videos") {
  S.type = "Video";
  S.open = false;
  S.id = items()[0].id;
}
nav();
inspect();
library();

if (location.hash === "#filters") showFilters();
if (location.hash === "#download") formats(current());
if (location.hash === "#review") route("Pending Review");
if (location.hash === "#logos") route("Logos");
