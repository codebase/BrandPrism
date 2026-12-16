<template>
  <dialog ref="dialog" class="import-dialog" aria-labelledby="import-title" @keydown.stop @cancel.prevent="dismiss"
    @click.self="dismiss" @dragover.prevent.stop @drop.prevent.stop="drop">
    <div class="panel">
      <header>
        <h2 id="import-title">{{ $gettext("Import Files") }}</h2>
        <button v-if="!sending" ref="close" type="button" class="close" :aria-label="$gettext('Close')" @click="dismiss">
          <i class="mdi mdi-close" aria-hidden="true"></i>
        </button>
      </header>
      <div class="body">
        <template v-if="phase === 'pick'">
          <p>{{ $gettext("Choose a folder, individual files or a ZIP. Review what goes into your library before importing.") }}</p>
          <div class="picker pair">
            <input ref="pickFolder" type="file" multiple webkitdirectory hidden @change="picked" />
            <input ref="pickFiles" type="file" multiple hidden @change="picked" />
            <button ref="choose" type="button" class="choose-folder" @click="$refs.pickFolder.click()">
              <i class="mdi mdi-folder-outline" aria-hidden="true"></i>{{ $gettext("Choose Folder") }}
            </button>
            <button type="button" class="choose-files" @click="$refs.pickFiles.click()">
              <i class="mdi mdi-file-multiple-outline" aria-hidden="true"></i>{{ $gettext("Files or ZIP") }}
            </button>
          </div>
        </template>
        <section v-else-if="phase === 'scanning' || transferring" class="progress-panel" role="status">
          <strong>{{ progressTitle }}</strong>
          <progress max="1" :value="progress" :aria-label="progressTitle"></progress>
          <p v-if="transferring">
            {{ $gettext("%{done} of %{total} processed", { done: index, total: queue.length }) }}
            <span v-if="repeated"> · {{ $gettext("%{n} duplicates skipped", { n: repeated }) }}</span>
          </p>
          <bdi v-if="queue[index]" :title="queue[index].path">{{ queue[index].path }}</bdi>
        </section>
        <template v-else>
          <div class="source">
            <i class="mdi mdi-folder-open" aria-hidden="true"></i>
            <bdi :title="source">{{ source }}</bdi>
            <button type="button" class="link" @click="reset">{{ $gettext("Change Source") }}</button>
          </div>
          <div class="pair fields">
            <label>{{ $gettext("Brand") }}
              <select v-model="brand" name="brand" :disabled="lockedBrand" @change="switchBrand">
                <option value="">{{ $gettext("Unassigned") }}</option>
                <option v-for="item in availableBrands" :key="item.UID" :value="item.UID">{{ item.Name }}</option>
              </select>
            </label>
            <label>{{ $gettext("Campaign") }}
              <select v-model="campaign" name="campaign" :disabled="!campaigns.length" @change="switchDestination">
                <option value="">{{ $gettext("No Campaign") }}</option>
                <option v-for="item in campaigns" :key="item.UID" :value="item.UID">{{ item.Name }}</option>
              </select>
            </label>
          </div>
          <div class="pair destinations">
            <div class="destination">
              <label for="import-collection">{{ $gettext("Collection") }}</label>
              <div class="folder-control">
                <select v-if="collection !== '/'" id="import-collection" v-model="collection" name="collection"
                  :disabled="phase !== 'ready'" @change="selectCollection">
                  <option value="">{{ $gettext("No Collection") }}</option>
                  <option v-for="item in collectionChoices" :key="item.UID" :value="item.UID">{{ item.Name }}</option>
                  <option value="/">{{ $gettext("New Collection…") }}</option>
                </select>
                <input v-else id="import-collection" ref="collection" v-model="newCollection" type="text" name="new-collection"
                  autocomplete="off" :aria-invalid="!validCollection" :placeholder="$gettext('Collection Name')" />
                <button v-if="collection === '/'" type="button" class="folder-action" :aria-label="$gettext('Choose Existing Collection')"
                  :title="$gettext('Choose Existing Collection')" @click="collection = ''">
                  <i class="mdi mdi-close" aria-hidden="true"></i>
                </button>
              </div>
              <p v-if="phase === 'ready' && !validCollection && collection !== '/'">{{ $gettext("Choose an available collection.") }}</p>
              <p v-if="collection === '/' && !validCollection && newCollection">{{ $gettext("Use a short, valid collection name.") }}</p>
            </div>
            <div class="destination">
              <label for="import-folder">{{ $gettext("Destination folder") }}</label>
              <div class="folder-control">
                <select v-if="!creating" id="import-folder" v-model="target" name="folder" @change="selectFolder">
                  <option value="">{{ $gettext("Library Root") }}</option>
                  <option v-for="path in choices" :key="path" :value="path">{{ path }}</option>
                  <option value="/">{{ $gettext("New Folder…") }}</option>
                </select>
                <input v-else id="import-folder" ref="folder" v-model="newFolder" type="text" name="new-folder"
                  autocomplete="off" :aria-invalid="!validFolder" :placeholder="$gettext('Folder or Nested/Folder')" />
                <button type="button" class="folder-action" :aria-label="creating ? $gettext('Choose Existing Folder') : $gettext('New Folder')"
                  :title="creating ? $gettext('Choose Existing Folder') : $gettext('New Folder')" @click="editFolder(!creating)">
                  <i class="mdi" :class="creating ? 'mdi-folder-search-outline' : 'mdi-folder-plus-outline'" aria-hidden="true"></i>
                </button>
              </div>
              <p v-if="!validFolder && newFolder">{{ $gettext("Use a relative folder path with ordinary names separated by a slash.") }}</p>
            </div>
          </div>
          <label v-if="inventory.folders" class="preserve">
            <input v-model="preserve" type="checkbox" name="preserve" />{{ $gettext("Keep Folder Structure") }}
          </label>
          <div v-if="phase === 'checking'" class="checking" role="status">{{ $gettext("Checking for duplicates…") }}</div>
          <div v-else-if="phase === 'ready'" class="selection">
            <div class="select-all">
              <label><input type="checkbox" :checked="allChecked" :indeterminate="!!selected.length && !allChecked"
                :disabled="!inventory.available.length" @change="select(inventory.available, $event.target.checked)" />
                {{ $gettext("Select All") }}
              </label>
              <small v-if="inventory.duplicates">{{ inventory.duplicates === 1 ? $gettext("1 duplicate") : $gettext("%{n} duplicates", { n: inventory.duplicates }) }}</small>
              <small v-if="inventory.skipped">{{ $gettext("%{n} skipped", { n: inventory.skipped }) }}</small>
            </div>
            <ul :aria-label="$gettext('Import Selection')">
              <li v-for="row in rows" :key="row.key" :class="{ unavailable: !row.available.length }"
                :style="{ '--indent': Math.min(row.depth, 6) }">
                <input type="checkbox" :checked="!!row.checked && row.checked === row.available.length"
                  :indeterminate="!!row.checked && row.checked < row.available.length" :disabled="!row.available.length"
                  :aria-label="$gettext('Select %{name}', { name: row.path })" @change="select(row.available, $event.target.checked)" />
                <button v-if="row.folder" type="button" class="disclosure" :aria-expanded="expanded.has(row.path)"
                  @click="toggle(row.path)" @keydown.left.prevent="toggle(row.path, false)" @keydown.right.prevent="toggle(row.path, true)">
                  <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
                  <i class="mdi mdi-folder" aria-hidden="true"></i>
                  <bdi :title="row.path">{{ row.name }}</bdi>
                  <small>{{ row.checked }} / {{ row.total }}</small>
                </button>
                <button v-else type="button" class="file" :disabled="!!row.reason" :title="row.path"
                  @click="select(row.available, !row.checked)">
                  <i :class="['mdi', row.icon]" aria-hidden="true"></i>
                  <bdi>{{ row.name }}</bdi>
                  <small>{{ row.reason ? skipLabel(row.reason) : size(row.size) }}</small>
                </button>
              </li>
              <li v-if="more"><button type="button" class="link show-more" @click="limit += 150">{{ $gettext("Show More") }}</button></li>
            </ul>
            <p v-if="!inventory.available.length">{{ $gettext("No new files to import. Choose another source or destination.") }}</p>
          </div>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
      <footer v-if="phase !== 'pick'">
        <span v-if="phase === 'ready'" role="status">
          {{ $gettext("%{n} selected", { n: selected.length }) }} · {{ size(totalBytes) }}
        </span>
        <button v-if="sending" ref="pause" type="button" class="muted-action pause" :disabled="pausing" @click="pausing = true">
          {{ pausing ? $gettext("Pausing…") : $gettext("Pause") }}
        </button>
        <template v-else>
          <button type="button" class="muted-action cancel" @click="dismiss">{{ transferring ? $gettext("Stop") : $gettext("Cancel") }}</button>
          <button v-if="phase === 'ready'" type="button" class="main-action start" :disabled="!canStart" @click="start">
            {{ $gettext("Import") }}
          </button>
          <button v-else-if="phase === 'check-error'" type="button" class="main-action retry" @click="checkDestination">{{ $gettext("Retry") }}</button>
          <button v-else-if="transferring" ref="resume" type="button" class="main-action resume" @click="transfer(true)">
            {{ phase === "failed" ? $gettext("Retry") : $gettext("Continue") }}
          </button>
        </template>
      </footer>
    </div>
  </dialog>
</template>

<script>
import { markRaw } from "vue";
import util from "common/util";
import { inspectFiles } from "common/import-files";
import { assetError, storageFull } from "common/managed-assets";
import { collections, destinations, droppedFiles, findDuplicates, importFile } from "common/import-destination";

// usableFolder checks the final relative folder without silently rewriting the destination.
function usableFolder(folder) {
  const parts = folder.split("/");
  const bytes = new TextEncoder();
  return !folder || (parts.length <= 32 && bytes.encode(folder).length <= 1024 && parts.every(name =>
    name && !name.startsWith(".") && name === name.trim() && !name.endsWith(".") && bytes.encode(name).length <= 255 &&
    !/^(?:__MACOSX|_netrc|client_secret|join_token|signing\.key)$/i.test(name) && !/\.rclonelink$/i.test(name) &&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name) &&
    !/[\\|"?*%<>{}:~$\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(name)));
}

// fileIcon chooses a small non-executing file indicator, including for untrusted SVGs.
function fileIcon(path) {
  if (/\.(png|gif|jpeg|jpg|webp|svg|avif)$/i.test(path)) {
    return "mdi-file-image-outline";
  }
  return /\.(mov|mp4|webm)$/i.test(path) ? "mdi-file-video-outline" : "mdi-file-outline";
}

// inventory builds one compact selection tree from the relative paths and scoped duplicate results.
function inventory(items, duplicates) {
  const root = { children: [], available: [], duplicates: 0, skipped: 0, folders: false };
  const folders = new Map(), seen = new Set();
  for (const [index, item] of items.entries()) {
    const parts = item.path.split("/");
    const name = parts.pop();
    let parent = root, path = "";
    const parents = [root];
    for (const part of parts) {
      path = path ? path + "/" + part : part;
      if (!folders.has(path)) {
        const folder = { folder: true, name: part, path, key: "dir/" + path, children: [], available: [], total: 0 };
        folders.set(path, folder);
        parent.children.push(folder);
        root.folders = true;
      }
      parent = folders.get(path);
      parent.total++;
      parents.push(parent);
    }
    const reason = item.reason || (duplicates.has(item.sha256) || seen.has(item.sha256) ? "duplicate" : "");
    const leaf = { name, path: item.path, key: "file/" + index, reason, size: item.size, icon: fileIcon(name), available: [] };
    parent.children.push(leaf);
    if (reason) {
      root[reason === "duplicate" ? "duplicates" : "skipped"]++;
    } else {
      seen.add(item.sha256);
      for (const node of [...parents, leaf]) {
        node.available.push(item);
      }
    }
  }
  return root;
}

export default {
  name: "ImportDialog",
  props: {
    files: { type: Array, default: () => [] },
    brands: { type: Array, default: () => [] },
    brandId: { type: String, default: "" },
    campaignId: { type: String, default: "" },
    collectionId: { type: String, default: "" },
    lockedBrand: Boolean,
    folder: { type: String, default: "" },
  },
  emits: ["close", "complete"],
  data() {
    return {
      phase: "pick", source: "", brand: this.brandId, campaign: this.campaignId, choices: [],
      collection: this.collectionId, collectionChoices: [], newCollection: "", assignedCollection: "",
      target: this.folder, creating: false, newFolder: "", preserve: true,
      items: [], excluded: new Set(), expanded: new Set(), duplicates: new Set(), limit: 150,
      queue: [], index: 0, loaded: 0, repeated: 0, pausing: false, scanning: undefined, error: "",
    };
  },
  computed: {
    availableBrands() {
      return this.brands.filter(item => item.UID && item.Name && !item.DeletedAt);
    },
    campaigns() {
      const saved = this.availableBrands.find(item => item.UID === this.brand);
      return (saved?.Campaigns || []).filter(item => item.UID && item.Name && !item.DeletedAt &&
        (!item.BrandID || item.BrandID === this.brand));
    },
    // validScope prevents a stale saved brand or campaign falling back to the root.
    validScope() {
      return (!this.lockedBrand || (this.brand && this.brand === this.brandId)) &&
        (!this.brand || this.availableBrands.some(item => item.UID === this.brand)) &&
        (!this.campaign || this.campaigns.some(item => item.UID === this.campaign));
    },
    destination() {
      return this.creating ? this.newFolder.normalize("NFC") : this.target;
    },
    validFolder() {
      return (!this.creating || this.destination.length > 0) && usableFolder(this.destination);
    },
    collectionName() {
      return this.collection === "/" ? this.newCollection.trim().normalize("NFC") : "";
    },
    validCollection() {
      if (this.collection !== "/") {
        return !this.collection || this.collectionChoices.some(item => item.UID === this.collection);
      }
      const name = this.collectionName;
      return !!name && name !== "." && name !== ".." && new TextEncoder().encode(name).length <= 128 &&
        !/[/\\\p{Cc}\p{Cf}\p{Cs}]/u.test(name);
    },
    inventory() {
      return inventory(this.items, this.duplicates);
    },
    selected() {
      return this.inventory.available.filter(item => !this.excluded.has(item.path));
    },
    allChecked() {
      return !!this.selected.length && this.selected.length === this.inventory.available.length;
    },
    totalBytes() {
      return this.selected.reduce((sum, item) => sum + item.size, 0);
    },
    canStart() {
      return this.phase === "ready" && !!this.selected.length && this.validScope && this.validCollection && this.validFolder;
    },
    // visible flattens only expanded rows and limits live DOM controls for large ZIPs.
    visible() {
      const rows = [];
      const visit = node => {
        for (const item of node.children) {
          if (rows.length > this.limit) {
            return;
          }
          const checked = item.available.reduce((count, entry) => count + Number(!this.excluded.has(entry.path)), 0);
          rows.push({ ...item, checked, depth: node.depth ?? 0 });
          if (item.folder && this.expanded.has(item.path)) {
            visit({ children: item.children, depth: (node.depth ?? 0) + 1 });
          }
        }
      };
      visit(this.inventory);
      return rows;
    },
    rows() {
      return this.visible.slice(0, this.limit);
    },
    more() {
      return this.visible.length > this.limit;
    },
    sending() {
      return this.phase === "sending";
    },
    transferring() {
      return this.queue.length > 0;
    },
    progress() {
      return this.transferring ? (this.index + this.loaded) / this.queue.length : this.scanning;
    },
    progressTitle() {
      if (!this.transferring) {
        return this.$gettext("Reading files…");
      }
      if (this.phase === "failed") {
        return this.$gettext("Import interrupted");
      }
      return this.phase === "paused" ? this.$gettext("Import paused") : this.$gettext("Importing files…");
    },
  },
  mounted() {
    this.opener = document.activeElement;
    this.$refs.dialog.showModal();
    this.$refs.close.focus();
    if (this.files.length) {
      this.scan(this.files);
    }
  },
  beforeUnmount() {
    this.operation?.abort();
    this.$refs.dialog.close();
    this.opener?.focus({ preventScroll: true });
  },
  methods: {
    size: util.formatBytes,
    // skipLabel keeps raw server or archive text out of messages.
    skipLabel(reason) {
      return {
        duplicate: this.$gettext("Duplicate"), too_large: this.$gettext("Too Large"),
        unsafe_name: this.$gettext("Unsafe Name"), hidden: this.$gettext("Hidden"),
        metadata: this.$gettext("Metadata"), empty: this.$gettext("Empty"),
        unreadable: this.$gettext("Unreadable"), archive: this.$gettext("Archive"),
      }[reason] || this.$gettext("Unsupported");
    },
    // begin aborts stale scans and prevents older results from replacing the current selection.
    begin(phase) {
      this.operation?.abort();
      this.operation = new AbortController();
      this.phase = phase;
      this.error = "";
      return this.operation.signal;
    },
    reset() {
      this.begin("pick");
      this.items = [];
      this.limit = 150;
      this.excluded.clear();
      this.expanded.clear();
      this.duplicates.clear();
      this.$nextTick(() => this.$refs.choose?.focus());
    },
    picked(event) {
      this.scan(Array.from(event.target.files));
    },
    // drop captures directory handles synchronously while the browser grants access.
    async drop(event) {
      if (this.phase !== "pick") {
        return;
      }
      const entries = Array.from(event.dataTransfer.items || [], item => item.webkitGetAsEntry?.()).filter(Boolean);
      if (!entries.some(entry => entry.isDirectory)) {
        this.scan(Array.from(event.dataTransfer.files));
        return;
      }
      const signal = this.begin("scanning");
      try {
        const files = await droppedFiles(entries);
        if (!signal.aborted) {
          this.phase = "pick";
          this.scan(files);
        }
      } catch {
        if (!signal.aborted) {
          this.phase = "pick";
          this.error = this.$gettext("Could not read this folder. Try Choose Folder.");
        }
      }
    },
    // scan reads local metadata and hashes before contacting the selected library.
    async scan(files) {
      if (!files.length || this.phase !== "pick") {
        return;
      }
      const signal = this.begin("scanning");
      this.scanning = undefined;
      this.source = (files[0].path || files[0].webkitRelativePath)?.split("/")[0] ||
        (files.length === 1 ? files[0].name : this.$gettext("%{n} files", { n: files.length }));
      try {
        const items = await inspectFiles(files, { signal, onProgress: ({ scanned, total }) => {
          if (!signal.aborted && total) {
            this.scanning = scanned / total;
          }
        } });
        if (signal.aborted) {
          return;
        }
        this.items = markRaw(items);
        if (this.inventory.children.length === 1 && this.inventory.folders) {
          this.expanded.add(this.inventory.children[0].path);
        }
        await this.checkDestination();
      } catch {
        if (!signal.aborted) {
          this.phase = "pick";
          this.error = globalThis.crypto?.subtle
            ? this.$gettext("Could not read this selection. Choose accessible files or an unencrypted ZIP with safe paths.")
            : this.$gettext("Open this library over HTTPS or localhost to verify files before importing.");
        }
      }
    },
    switchBrand() {
      this.campaign = "";
      this.collection = this.newCollection = "";
      this.collectionChoices = [];
      this.switchDestination();
    },
    selectCollection() {
      if (this.collection === "/") {
        this.$nextTick(() => this.$refs.collection?.focus());
      }
    },
    switchDestination() {
      this.target = this.newFolder = "";
      this.creating = false;
      this.choices = [];
      this.checkDestination();
    },
    // checkDestination rechecks duplicates for the exact selected brand and campaign.
    async checkDestination() {
      const signal = this.begin("checking");
      if (!this.validScope) {
        this.phase = "check-error";
        this.error = this.$gettext("Choose an available brand and campaign.");
        return;
      }
      const params = { brandID: this.brand, campaignID: this.campaign, signal };
      try {
        const [folders, duplicates, choices] = await Promise.all([
          destinations(params), findDuplicates(this.items, params), collections({ brandID: this.brand, signal }),
        ]);
        if (!signal.aborted) {
          this.duplicates = markRaw(duplicates);
          this.collectionChoices = choices;
          this.choices = [...new Set([...folders, this.target])].filter(Boolean);
          this.phase = "ready";
        }
      } catch {
        if (!signal.aborted) {
          this.phase = "check-error";
          this.error = this.$gettext("Could not check the destination. Try again.");
        }
      }
    },
    editFolder(creating) {
      this.creating = creating;
      if (creating) {
        this.$nextTick(() => this.$refs.folder?.focus());
      }
    },
    selectFolder() {
      if (this.target === "/") {
        this.target = "";
        this.editFolder(true);
      }
    },
    toggle(path, open = !this.expanded.has(path)) {
      if (open) {
        this.expanded.add(path);
      } else {
        this.expanded.delete(path);
      }
    },
    select(items, checked) {
      for (const item of items) {
        if (checked) {
          this.excluded.delete(item.path);
        } else {
          this.excluded.add(item.path);
        }
      }
    },
    // start pins the paths and validates the whole selection before sending any file.
    start() {
      if (!this.canStart) {
        return;
      }
      const queue = this.selected.map(item => {
        const parent = this.preserve ? item.path.split("/").slice(0, -1).join("/") : "";
        const folder = [this.destination, parent].filter(Boolean).join("/");
        return { ...item, folder };
      });
      if (!queue.every(item => usableFolder(item.folder))) {
        this.error = this.$gettext("A selected path is too long or unsafe. Shorten the destination or turn off Keep Folder Structure.");
        return;
      }
      this.queue = markRaw(queue);
      this.assignedCollection = this.collection === "/" ? "" : this.collection;
      this.transfer(false);
    },
    // transfer sends one file at a time and rechecks uncertain files before any retry.
    async transfer(recheck) {
      if (!this.transferring || this.sending || !this.validScope) {
        return;
      }
      const signal = this.begin("sending");
      this.pausing = false;
      this.$nextTick(() => this.$refs.pause?.focus());
      const params = { brandID: this.brand, campaignID: this.campaign, signal };
      try {
        const duplicates = recheck ? await findDuplicates(this.queue.slice(this.index), params) : new Set();
        while (this.index < this.queue.length && !signal.aborted && !this.pausing) {
          const entry = this.queue[this.index];
          let duplicate = duplicates.has(entry.sha256);
          if (!duplicate) {
            const file = await entry.read(signal);
            if (signal.aborted || this.pausing) {
              break;
            }
            const result = await importFile(file, { ...params, folder: entry.folder, sha256: entry.sha256,
              collectionID: this.assignedCollection, newCollection: this.assignedCollection ? "" : this.collectionName,
              onUploadProgress: ({ progress }) => {
                if (!signal.aborted && Number.isFinite(progress)) {
                  this.loaded = Math.max(0, Math.min(1, progress));
                }
              } });
            duplicate = result.duplicate;
            if (!duplicate && result.collectionID) {
              this.assignedCollection = result.collectionID;
            }
          }
          if (duplicate) {
            this.repeated++;
          }
          this.index++;
          this.loaded = 0;
        }
        if (signal.aborted) {
          return;
        }
        if (this.index === this.queue.length) {
          this.finish();
        } else {
          this.phase = "paused";
          this.$nextTick(() => this.$refs.resume?.focus());
        }
      } catch (error) {
        if (!signal.aborted) {
          this.phase = "failed";
          this.$nextTick(() => this.$refs.resume?.focus());
          this.loaded = 0;
          this.error = storageFull(error) ? assetError(error) : this.$gettext("Completed files are safe. Retry checks for duplicates before continuing.");
        }
      }
    },
    // finish reports only retained uploads and lets the library refresh after partial work.
    finish() {
      this.operation?.abort();
      this.$emit("complete", { brandID: this.brand, campaignID: this.campaign, folder: this.destination,
        ...(this.assignedCollection && { collectionID: this.assignedCollection }), count: this.index - this.repeated });
    },
    dismiss() {
      if (this.sending) {
        this.pausing = true;
      } else if (this.index > this.repeated) {
        this.finish();
      } else {
        this.operation?.abort();
        this.$emit("close");
      }
    },
  },
};
</script>

<style scoped>
:global(html:has(.import-dialog[open])) { overflow: hidden; }
.import-dialog {
  --ink: var(--v-theme-on-surface, 24, 25, 29);
  --fill: rgba(var(--ink), .055);
  --rule: rgba(var(--ink), .11);
  --muted: rgba(var(--ink), .66);
  --accent: #0769d2;
  --pad: clamp(14px, 3.4vw, 26px);
  width: min(620px, calc(100vw - 24px));
  max-width: none;
  max-height: none;
  border: 1px solid var(--rule);
  border-radius: 24px;
  padding: 0;
  margin: auto;
  overflow: hidden;
  color: rgb(var(--ink));
  background: rgb(var(--v-theme-surface, 255, 255, 255));
  font: 400 15px/1.4 var(--library-font, system-ui, sans-serif);
  letter-spacing: -.015em;
  box-shadow: 0 24px 80px #0003, 0 2px 8px #0001;
  overscroll-behavior: contain;
}
body.dark-theme .import-dialog, .v-theme--dark .import-dialog { --accent: #6fb5ff; color-scheme: dark; }
.import-dialog::backdrop { background: #0e182c61; backdrop-filter: blur(4px); }
.panel { display: grid; grid-template-rows: auto minmax(0,1fr) auto; max-height: calc(100dvh - 28px); }
header, footer, button, .source, .folder-control, .preserve, .select-all, .select-all label, li {
  display: flex; align-items: center; gap: 9px;
}
header, footer { padding-inline: var(--pad); justify-content: space-between; }
header { padding-block: 19px 12px; }
h2 { font-size: 24px; font-weight: 650; line-height: 1.2; letter-spacing: -.045em; }
.body { padding: 0 var(--pad) 20px; overflow: auto; overscroll-behavior: contain; min-width: 0; }
p, small { color: var(--muted); }
p { font-size: 14px; margin: 0; }
p[role="alert"] { margin-top: 14px; color: rgb(var(--v-theme-error, 177, 46, 32)); }
small { font-size: 12px; font-weight: 450; font-variant-numeric: tabular-nums; white-space: nowrap; }
button, input, select { font: inherit; letter-spacing: inherit; color: inherit; }
button { justify-content: center; font-size: 14px; font-weight: 550; min-height: 38px; border-radius: 20px; }
button:enabled, input[type="checkbox"]:enabled, select:enabled, .preserve { cursor: pointer; }
button:disabled, select:disabled { opacity: .55; cursor: default; }
:is(button, input, select):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.mdi { font-size: 20px; }
.close { width: 34px; min-height: 34px; background: var(--fill); }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.picker { padding: 19px 0 5px; }
.picker button { flex-direction: column; min-height: 120px; padding: 10px; background: var(--fill); border-radius: 16px; }
.picker .mdi { color: var(--accent); font-size: 34px; }
.source { margin-bottom: 18px; color: var(--muted); font-size: 14px; }
.source .mdi, .disclosure .mdi-folder, .link { color: var(--accent); }
bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; text-align: start; }
.link { margin-inline-start: auto; font-size: 13px; flex-shrink: 0; min-height: 30px; }
.fields label, .destination label { display: block; min-width: 0; font-size: 13px; font-weight: 550; }
.destination { min-width: 0; }
.destinations, .preserve { margin-top: 12px; }
.destination p { margin-top: 6px; font-size: 13px; }
select, input[type="text"], .folder-action {
  min-width: 0; margin-top: 5px; background: var(--fill); border: 1px solid var(--rule); border-radius: 11px; height: 41px;
}
select, input[type="text"] { appearance: auto; width: 100%; font-size: 15px; font-weight: 450; padding-inline: 10px; }
option { color: rgb(var(--ink)); background: rgb(var(--v-theme-surface, 255,255,255)); }
.folder-action { min-width: 42px; }
input[type="checkbox"] { appearance: auto; accent-color: #0876e6; width: 17px; height: 17px; flex: none; margin: 0; }
.preserve { font-size: 14px; min-height: 28px; }
.selection, .checking { margin-top: 14px; }
.select-all { padding: 9px 12px; flex-wrap: wrap; font-size: 13px; }
.select-all label { margin-inline-end: auto; font-weight: 600; }
.selection { border: 1px solid var(--rule); border-radius: 14px; overflow: hidden; }
.select-all { background: var(--fill); }
.selection p { padding: 10px; text-align: center; }
ul { list-style: none; padding: 0; max-height: min(35dvh, 288px); overflow-y: auto; overscroll-behavior: contain; }
li { min-width: 0; padding: 0 12px; padding-inline-start: calc(12px + var(--indent, 0) * 16px); border-top: 1px solid var(--rule); }
li button { min-width: 0; flex: 1; gap: 6px; min-height: 41px; border-radius: 8px; justify-content: start; }
li small { margin-inline-start: auto; }
li .file { font-weight: 430; }
.file .mdi { color: var(--muted); }
.disclosure .mdi-chevron-right { color: var(--muted); font-size: 16px; }
.disclosure[aria-expanded="true"] .mdi-chevron-right { transform: rotate(90deg); }
.show-more { justify-content: center; }
.progress-panel { display: grid; gap: 12px; padding: 16px 0 4px; }
.progress-panel bdi { font-size: 14px; }
progress { appearance: auto; accent-color: #0876e6; width: 100%; height: 8px; border: 0; }
footer { padding-block: 14px; border-top: 1px solid var(--rule); justify-content: flex-end; }
footer span { margin-inline-end: auto; color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
footer button { padding: 9px 18px; }
.main-action { background: #0769d2; color: white; }
.muted-action { background: var(--fill); }
@media (hover: hover) {
  button:enabled:hover { opacity: .77; }
  li:not(.unavailable):hover { background: var(--fill); }
}
@media (max-width: 520px) {
  .import-dialog { border-radius: 19px; }
  header { padding-block: 14px 8px; }
  .source { margin-bottom: 10px; }
  .pair { gap: 8px; }
  .destinations { grid-template-columns: 1fr; }
  select, input[type="text"] { padding-inline: 6px; font-size: 16px; }
  li { padding-inline-start: calc(10px + var(--indent, 0) * 8px); }
  li button { min-height: 44px; }
  footer button { padding-inline: 13px; }
}
@media (max-width: 420px) {
  footer { flex-wrap: wrap; gap: 8px; }
  footer span { flex-basis: 100%; }
  footer button { flex: 1; }
}
</style>
