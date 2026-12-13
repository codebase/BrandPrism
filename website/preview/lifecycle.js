// The public preview keeps edits and object URLs in this tab only. A revision
// belongs to one variation, while descriptive metadata belongs to the stack.
function versionOf(a, n = variant(a)) {
  return a.files[n].version || (n === 0 ? a.version : 1) || 1;
}

function lifecycleActions(a) {
  if (S.trash.has(a.id)) return "";
  const status = displayed(a).status;
  return `<div class="life-tools">
    <button data-action="life-edit">Edit details</button>
    ${status === "Expired" ? "" : `<button data-action="life-review">${status === "In review" ? "Review" : status === "Approved" ? "Approval" : "Submit for review"}</button>`}
    <button data-action="life-replace">Replace</button>
  </div>`;
}

function lifecycleHistory(a) {
  const n = variant(a);
  const versions = a.revisions?.[n] || [];
  const events = (a.activity || []).filter((e) => e.index == null || e.index === n);
  const row = (label, f, stamp, extra = "") =>
    `<div class="life-row"><strong>${label}</strong>
      <span><bdi>${esc(f.name)}</bdi> · ${size(f)}</span>
      <small>${esc(stamp)}</small>${extra}</div>`;
  const prior = versions.map(({ version, f, date }, i) =>
    row(
      "Version " + version,
      f,
      date,
      S.trash.has(a.id)
        ? ""
        : `<button class="textlink" data-action="life-restore:${i}">Restore version ${version}</button>`,
    ),
  );
  const log = events.map(
    (e) => `<div class="life-row"><strong>${esc(e.label)}</strong>
    <small>You · ${esc(e.time)}</small>${e.note ? `<p>${esc(e.note)}</p>` : ""}</div>`,
  );
  return `<div class="detail-section life-history"><h3>Versions${a.files.length > 1 ? " · Variation " + (n + 1) : ""}</h3>
    ${row("Version " + versionOf(a) + " · Current", file(a), file(a).date || a.date)}
    ${prior.join("")}</div>
    <div class="detail-section life-history"><h3>Activity</h3>${log.join("")}
    <div class="life-row"><strong>Added to library</strong><small>${a.local ? "You" : "Brand Studio"} · ${esc(a.date)}</small></div></div>`;
}

function lifecycleFields(a) {
  const fields = [
    ["title", "Title", "text", 255],
    ["desc", "Description", "textarea", 8192],
    ["tags", "Tags", "text", 4096],
    ["rights", "Usage rights", "textarea", 4096],
    ["expires", "Valid through (UTC)", "date"],
  ];
  return fields
    .map(([id, label, type, limit]) => {
      const value = esc(a[id] || "");
      const input =
        type === "textarea"
          ? `<textarea id="life-${id}" rows="2" maxlength="${limit}">${value}</textarea>`
          : `<input id="life-${id}" type="${type}" value="${value}" ${limit ? 'maxlength="' + limit + '"' : ""} ${id === "title" ? "required" : ""}>`;
      return `<label>${label}${input}</label>`;
    })
    .join("");
}

function lifecycleLog(a, label, note = "", index = variant(a)) {
  const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  a.activity ??= [];
  a.activity.unshift({ label, note, index, time });
  hide();
  nav();
  tray();
  filterItems();
  toast(label);
}

function lifecycleRevision(a, replacement, label, note) {
  const n = variant(a);
  const version = versionOf(a);
  const previous = file(a);
  a.revisions ??= {};
  a.revisions[n] ??= [];
  a.revisions[n].unshift({
    version,
    f: previous,
    date: previous.date || a.date,
    type: a.type,
    bg: a.bg,
  });
  const { f, type, bg } = replacement;
  Object.assign(a, { type, bg });
  a.files[n] = { ...f, version: version + 1, date: "Today" };
  if (n) a.files[n].status = "Draft";
  else {
    delete a.files[n].status;
    a.status = "Draft";
    a.version = version + 1;
  }
  S.chosen.delete(key(a));
  lifecycleLog(a, label, note);
}

async function lifecycleRun(k, v, a) {
  if (!k.startsWith("life-")) return false;
  if (!a || S.trash.has(a.id)) return true;
  const n = variant(a);
  const status = displayed(a).status;
  const intro = `<p><bdi>${esc(a.title)}</bdi>${a.files.length > 1 ? " · Variation " + (n + 1) : ""} · v${versionOf(a)} · ${esc(status)}</p>`;
  const cancel = action("dismiss", "Cancel", "outline");
  const note = (label) =>
    `<label>${label}<textarea id="life-note" rows="3" maxlength="4096" placeholder="Optional"></textarea></label>`;
  if (k === "life-edit") {
    show(
      k,
      "Edit details",
      lifecycleFields(a) +
        `<p>Saving changes returns ${a.files.length > 1 ? "all variations" : "this file"} to Draft. Changes last until reload.</p>`,
      cancel + action("life-save", "Save changes", "primary"),
      "life-dialog",
    );
  } else if (k === "life-save") {
    const changes = {};
    for (const field of ["title", "desc", "tags", "rights", "expires"]) {
      const input = $("#life-" + field);
      if (!input.reportValidity()) return true;
      const value = input.value.trim();
      if (field === "title" && !value) {
        input.focus();
        return true;
      }
      if (value !== (a[field] || "")) changes[field] = value;
    }
    if (!Object.keys(changes).length) {
      hide();
      return true;
    }
    Object.assign(a, changes, { status: "Draft" });
    a.files.forEach((f, i) => {
      if (i) f.status = "Draft";
      else delete f.status;
    });
    lifecycleLog(a, "Details updated", "", null);
  } else if (k === "life-review" && status !== "Expired") {
    const actions = [];
    if (status !== "Draft") actions.push(action("life-decide:draft", "Return to draft", "outline"));
    if (["Draft", "Rejected"].includes(status))
      actions.push(action("life-decide:submit", "Submit for review", "primary"));
    if (status === "In review") {
      actions.push(action("life-decide:reject", "Reject", "life-reject"));
      actions.push(action("life-decide:approve", "Approve", "primary"));
    }
    show(
      k,
      "Review file",
      intro +
        note("Review note") +
        "<p>Review decisions stay in this preview. You can try both reviewer and contributor actions.</p>",
      actions.join(""),
      "life-dialog",
    );
  } else if (k === "life-decide" && status !== "Expired") {
    const decision = { draft: "Draft", submit: "In review", approve: "Approved", reject: "Rejected" }[v];
    if (n) file(a).status = decision;
    else a.status = decision;
    lifecycleLog(
      a,
      decision === "In review" ? "Submitted for review" : decision === "Draft" ? "Returned to draft" : decision,
      $("#life-note").value.trim(),
    );
  } else if (k === "life-replace") {
    show(
      k,
      "Replace file",
      intro +
        `<label>New version<input id="life-file" type="file" required ${a.files.length > 1 ? 'accept="image/jpeg,image/png,image/webp"' : ""}></label>` +
        note("Change note") +
        '<p id="life-message" role="status">The new file starts as a draft. Earlier versions stay available in this tab until reload.</p>',
      cancel + action("life-upload", "Add version", "primary"),
      "life-dialog",
    );
  } else if (k === "life-upload") {
    const input = $("#life-file");
    if (!input.reportValidity()) return true;
    const button = dialog.querySelector('[data-action="life-upload"]');
    button.disabled = input.disabled = true;
    const result = await lifecycleLocalFile(input.files[0]);
    if (!input.isConnected || !dialog.open) {
      URL.revokeObjectURL(result.f.src);
      for (const image of result.f.preview?.images || []) URL.revokeObjectURL(image.src);
      return true;
    }
    if (a.files.length > 1 && result.type !== "Image") {
      URL.revokeObjectURL(result.f.src);
      for (const image of result.f.preview?.images || []) URL.revokeObjectURL(image.src);
      $("#life-message").textContent = "Select a JPEG, PNG or WebP for this image stack.";
      button.disabled = input.disabled = false;
      return true;
    }
    lifecycleRevision(a, result, "New version added", $("#life-note").value.trim());
  } else if (k === "life-restore") {
    const previous = a.revisions[n][v];
    show(
      k,
      "Restore version " + previous.version + "?",
      `<p><bdi>${esc(previous.f.name)}</bdi> will become a new draft. The current file stays in history.</p>`,
      cancel + action("life-confirm:" + v, "Restore as draft", "primary"),
      "life-dialog",
    );
  } else if (k === "life-confirm") {
    const previous = a.revisions[n][v];
    lifecycleRevision(a, previous, "Restored version " + previous.version);
  }
  return true;
}

// lifecycleLocalFile keeps previews on each revision and original documents as opaque downloads.
async function lifecycleLocalFile(source) {
  const name =
    source.name
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/g, "_")
      .replace(/^\.+|[. ]+$/g, "") || "file";
  const types = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    mp4: "video/mp4",
    webm: "video/webm",
  };
  const ext = name.split(".").pop().toLowerCase();
  const mime = Object.hasOwn(types, ext) && types[ext] === source.type ? source.type : "";
  if (mime) {
    const video = mime.startsWith("video/");
    const el = video ? document.createElement("video") : new Image();
    const src = URL.createObjectURL(source);
    let timer;
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(reject, 6000);
        el[video ? "onloadedmetadata" : "onload"] = resolve;
        el.onerror = reject;
        if (video) el.preload = "metadata";
        el.src = src;
      });
      const w = video ? el.videoWidth : el.naturalWidth;
      const h = video ? el.videoHeight : el.naturalHeight;
      if (w && h)
        return { type: video ? "Video" : "Image", f: { src, thumb: src, name, bytes: source.size, w, h, mime } };
    } catch {
      /* Keep the file as a document. */
    } finally {
      clearTimeout(timer);
    }
    URL.revokeObjectURL(src);
  }
  const opaque = source.slice(0, source.size, "application/octet-stream");
  return {
    type: ext === "zip" ? "Archive" : "Document",
    f: {
      name,
      bytes: source.size,
      src: URL.createObjectURL(opaque),
      mime: opaque.type,
      preview: await readFilePreview(source, ext),
    },
  };
}

async function ingest(files) {
  const sources = Array.from(files);
  $("#upload").value = "";
  if (!sources.length || dialog.open) return;
  const added = [];
  for (const source of sources) {
    const { type, f } = await lifecycleLocalFile(source);
    const asset = {
      id: "local" + assets.length,
      title: f.name.replace(/\.[^.]+$/, "") || f.name,
      desc: "",
      local: true,
      status: "Draft",
      collection: "Uploads",
      date: "Today",
      version: 1,
      type,
      tags: "",
      colors: "",
      files: [f],
    };
    assets.unshift(asset);
    added.push(asset);
  }
  if (!collections.includes("Uploads")) collections.push("Uploads");
  if (!dialog.open) {
    route("All Assets");
    if (added.length === 1) focusOn(added[0]);
  }
  toast((added.length === 1 ? "Draft added" : added.length + " drafts added") + " · This tab only");
}
