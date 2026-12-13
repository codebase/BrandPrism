<template>
  <div>
    <div v-if="photos.length === 0" class="pa-3">
      <v-alert color="surface-variant" :icon="isSharedView ? 'mdi-image-off' : 'mdi-lightbulb-outline'" class="no-results" variant="outlined">
        <div v-if="sortedByEdited" class="font-weight-bold">
          {{ $gettext(`No recently edited pictures`) }}
        </div>
        <div v-else class="font-weight-bold">
          {{ $gettext(`No pictures found`) }}
        </div>
        <div class="mt-2">
          {{ $gettext(`Try again using other filters or keywords.`) }}
          <template v-if="!isSharedView && !$staticDemo">
            {{ $gettext(`In case pictures you expect are missing, please rescan your library and wait until indexing has been completed.`) }}
            <template v-if="$config.feature('review')">
              {{ $gettext(`Non-photographic and low-quality images require a review before they appear in search results.`) }}
            </template>
          </template>
        </div>
      </v-alert>
    </div>
    <div v-else-if="$staticDemo" class="search-results photo-results list-view demo-list">
      <div class="demo-row demo-head" aria-hidden="true">
        <span>{{ $gettext("Asset") }}</span>
        <span>{{ $gettext("Dimensions") }}</span>
        <span>{{ $gettext("Format") }}</span>
        <span>{{ $gettext("Variations") }}</span>
      </div>
      <div
        v-for="(m, index) in photos"
        :key="m.UID"
        class="demo-row result"
        :data-index="index"
        :data-uid="m.UID"
        :data-id="m.ID"
      >
        <button class="row-preview" type="button" :aria-label="m.Title || m.FileName" @click.stop="openPhoto(index)"></button>
        <img class="demo-thumb" :src="m.thumbnailUrl('tile_224')" alt="" loading="lazy" />
        <span class="demo-info">
          <bdi class="meta-title">{{ $util.balanceBidi(m.Title || m.FileName || m.getOriginalName()) }}</bdi>
          <bdi v-if="m.Caption" class="meta-caption">{{ $util.balanceBidi(m.Caption) }}</bdi>
        </span>
        <span class="demo-details">
          <span v-if="m.Width && m.Height" dir="ltr">{{ m.Width }} × {{ m.Height }} px</span>
          <span class="demo-format" dir="ltr">{{ assetFormat(m) }}</span>
        </span>
        <span v-if="m.Variants?.length > 1" class="demo-count">
          <i class="mdi mdi-image-multiple-outline" aria-hidden="true"></i>
          <span aria-hidden="true">{{ m.Variants.length }}</span>
          <span class="visually-hidden">{{ $gettext("View %{count} Variations", { count: m.Variants.length }) }}</span>
        </span>
        <asset-inspect-button v-if="inspectPhoto" :title="m.Title || m.FileName" @inspect="inspectPhoto(index)" />
      </div>
    </div>
    <div v-else class="search-results photo-results list-view" :class="{ 'asset-list': isAssetLibrary }">
      <div
        :class="$vuetify.display.smAndDown ? 'v-table--density-compact' : 'v-table--density-default'"
        class="v-table v-table--density-default v-table v-table--gridlines-horizontal v-table--hover v-datatable"
      >
        <div class="v-table__wrapper">
          <table>
            <thead :class="{ 'hidden-xs': !isAssetLibrary }">
              <tr>
                <th v-if="!$staticDemo" class="col-select"></th>
                <th class="col-preview"><span v-if="isAssetLibrary" class="visually-hidden">{{ $gettext("Preview") }}</span></th>
                <th class="col-auto text-start">
                  {{ showTitles ? $gettext("Title") : $gettext("File Name") }}
                </th>
                <template v-if="isAssetLibrary">
                  <th class="col-format text-start">{{ $gettext("Format") }}</th>
                  <th class="col-dimensions text-start">{{ $gettext("Dimensions") }}</th>
                </template>
                <th v-if="showDate" class="col-taken text-start hidden-xs">
                  {{ $gettext("Taken") }}
                </th>
                <th v-if="showCamera" class="col-md text-start hidden-sm-and-down">
                  {{ $gettext("Camera") }}
                </th>
                <th v-if="showPlace" class="col-lg text-start hidden-md-and-down">
                  {{ showName ? $gettext("Name") : $gettext("Location") }}
                </th>
                <th v-if="inspectPhoto" class="col-xs"><span class="visually-hidden">{{ $gettext("Details") }}</span></th>
                <th v-if="!isSharedView && featFavorites" class="col-xs text-center"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(m, index) in photos" :key="m.ID" ref="items" :data-index="index">
                <td v-if="!$staticDemo" :data-id="m.ID" :data-uid="m.UID" class="col-select" :class="{ 'is-selected': isSelected(m) }">
                  <button
                    class="input-select"
                    :aria-label="$gettext('Select')"
                    :aria-pressed="isSelected(m)"
                    @touchstart.passive="onMouseDown($event, index)"
                    @touchend.stop="onClick($event, index, true)"
                    @mousedown="onMouseDown($event, index)"
                    @contextmenu.stop="onContextMenu($event, index)"
                    @click.stop.prevent="onClick($event, index, true)"
                  >
                    <i class="mdi mdi-checkbox-marked select-on" />
                    <i class="mdi mdi-checkbox-blank-outline select-off" />
                  </button>
                </td>
                <td :data-id="m.ID" :data-uid="m.UID" class="media result col-preview" :class="m.classes()">
                  <div v-if="index < firstVisibleElementIndex || index > lastVisibleElementIndex" class="preview"></div>
                  <div
                    v-else
                    :style="`background-image: url(${m.thumbnailUrl('tile_224')})`"
                    class="preview"
                    :tabindex="isAssetLibrary ? 0 : undefined"
                    :role="isAssetLibrary ? 'button' : undefined"
                    :aria-label="isAssetLibrary ? $gettext('Preview') : undefined"
                    @keydown.enter.self.prevent="openPhoto(index)"
                    @keydown.space.self.prevent="openPhoto(index)"
                    @touchstart.passive="onMouseDown($event, index)"
                    @touchend.stop="onClick($event, index, false)"
                    @mousedown="onMouseDown($event, index)"
                    @contextmenu.stop="onContextMenu($event, index)"
                    @click.stop.prevent="onClick($event, index, false)"
                  >
                    <div class="preview__overlay"></div>
                    <button
                      v-if="m.Type === 'video' || m.Type === 'live' || m.Type === 'animated'"
                      class="input-open"
                      @click.stop.prevent="openPhoto(index, false)"
                    >
                      <i v-if="m.Type === 'live'" class="action-live" :title="$gettext('Live')"><icon-live-photo /></i>
                      <i v-else-if="m.Type === 'animated'" class="mdi mdi-file-gif-box" :title="$gettext('Animated')" />
                      <i v-else-if="m.Type === 'video'" class="mdi mdi-play" :title="$gettext('Video')" />
                    </button>
                  </div>
                </td>
                <td
                  class="meta-data meta-title col-auto text-start clickable"
                  :title="m.Title"
                  :tabindex="isAssetLibrary ? 0 : undefined"
                  @keydown.enter.prevent="isSharedView ? openPhoto(index) : editPhoto(index)"
                  @keydown.space.prevent="isSharedView ? openPhoto(index) : editPhoto(index)"
                  @click.exact="isSharedView ? openPhoto(index) : editPhoto(index)"
                >
                  <div class="text-truncate"><bdi :dir="showTitles && m.Title ? 'auto' : 'ltr'">{{ showTitles && m.Title ? $util.balanceBidi(m.Title) : m.getOriginalName() }}</bdi></div>
                  <div v-if="isAssetLibrary && fileDetails[index].note" class="asset-note text-truncate">
                    <bdi>{{ fileDetails[index].note }}</bdi>
                  </div>
                  <div v-if="context === contexts.Hidden && hiddenReason(m)" :title="hiddenReason(m)" class="meta-error text-truncate">
                    {{ hiddenReason(m) }}
                  </div>
                </td>
                <template v-if="isAssetLibrary">
                  <td class="col-format text-start">
                    <div class="asset-format text-truncate">{{ fileDetails[index].format }}</div>
                    <div v-if="fileDetails[index].size" class="asset-note text-truncate" dir="ltr">{{ fileDetails[index].size }}</div>
                    <div v-if="fileDetails[index].dimensions" class="asset-note compact-dimensions" dir="ltr">{{ fileDetails[index].dimensions }}</div>
                  </td>
                  <td class="col-dimensions text-start"><bdi dir="ltr">{{ fileDetails[index].dimensions || "—" }}</bdi></td>
                </template>
                <td v-if="showDate" class="meta-data meta-date hidden-xs text-start col-taken" :title="m.getDateString()">
                  <span class="text-truncate clickable" @click.stop.prevent="openDate(index)">
                    {{ m.shortDateString() }}
                  </span>
                </td>
                <td v-if="showCamera" class="meta-data hidden-sm-and-down text-start col-md">
                  <span class="text-truncate clickable" @click.stop.prevent="editPhoto(index)"> {{ m.CameraMake }} {{ m.CameraModel }} </span>
                </td>
                <td v-if="showPlace" class="meta-data hidden-md-and-down text-start col-lg">
                  <span v-if="m.Country !== 'zz' && showLocation" class="text-truncate clickable" @click.stop.prevent="openLocation(index)">
                    {{ m.locationInfo() }}
                  </span>
                  <span v-else class="text-truncate">
                    {{ m.locationInfo() }}
                  </span>
                </td>
                <td v-if="inspectPhoto" class="col-xs">
                  <asset-inspect-button :title="m.Title || m.getOriginalName()" @inspect="inspectPhoto(index)" />
                </td>
                <td v-if="!isSharedView && featFavorites" class="text-center col-xs">
                  <div class="table-actions">
                    <template v-if="index < firstVisibleElementIndex || index > lastVisibleElementIndex">
                      <div class="v-btn v-btn--icon v-btn--small" />
                    </template>

                    <template v-else>
                      <v-btn
                        icon
                        density="comfortable"
                        variant="text"
                        :aria-label="$gettext('Favorite')"
                        :aria-pressed="m.Favorite"
                        :ripple="false"
                        class="input-favorite"
                        @click.stop.prevent="m.toggleLike()"
                      >
                        <v-icon v-if="m.Favorite" icon="mdi-star" color="favorite" class="favorite-on"></v-icon>
                        <v-icon v-else icon="mdi-star-outline" color="on-surface" class="favorite-off"></v-icon>
                      </v-btn>
                    </template>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>
<script>
import { orderKey } from "common/sort";
import download from "common/download";
import Util from "common/util";
import $notify from "common/notify";
import { virtualizationTools } from "common/virtualization-tools";
import IconLivePhoto from "component/icon/live-photo.vue";
import { PhotoClipboard } from "common/clipboard";
import AssetInspectButton from "component/asset/inspect-button.vue";
import * as contexts from "options/contexts";

export default {
  name: "PPhotoViewList",
  components: {
    AssetInspectButton,
    IconLivePhoto,
  },
  props: {
    inspectPhoto: { type: Function, default: null },
    photos: {
      type: Array,
      default: () => [],
    },
    openPhoto: {
      type: Function,
      default: () => {},
    },
    editPhoto: {
      type: Function,
      default: () => {},
    },
    openDate: {
      type: Function,
      default: () => {},
    },
    openLocation: {
      type: Function,
      default: () => {},
    },
    album: {
      type: Object,
      default: () => {},
    },
    filter: {
      type: Object,
      default: () => {},
    },
    context: {
      type: String,
      default: "",
    },
    selectMode: Boolean,
    isSharedView: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    let m = this.$gettext("Couldn't find anything.");

    m += " " + this.$gettext("Try again using other filters or keywords.");

    if (!this.isSharedView && this.$config.feature("review")) {
      m += " " + this.$gettext("Non-photographic and low-quality images require a review before they appear in search results.");
    }
    const settings = this.$config.getSettings();
    const showTitles = settings.search.showTitles;
    const showCaptions = settings.search.showCaptions;

    return {
      showTitles,
      showCaptions,
      config: this.$config.values,
      notFoundMessage: m,
      showName: orderKey(this.filter.order) === "name",
      showLocation: this.$config.values.settings.features.places,
      hidePrivate: this.$config.values.settings.features.private,
      featFavorites: this.$config.feature("favorites"),
      contexts,
      mouseDown: {
        index: -1,
        scrollY: window.scrollY,
        timeStamp: -1,
      },
      firstVisibleElementIndex: 0,
      lastVisibleElementIndex: 0,
      visibleElementIndices: new Set(),
    };
  },
  computed: {
    isAssetLibrary() {
      return !this.$staticDemo && !this.album && this.$route?.name === "browse";
    },
    showDate() {
      return !this.isAssetLibrary || this.photos.some((m) => m.Year > 0);
    },
    showCamera() {
      return !this.isAssetLibrary || this.photos.some((m) => m.CameraID > 1 && (m.CameraMake || m.CameraModel));
    },
    showPlace() {
      return !this.isAssetLibrary || this.photos.some((m) => m.Country && m.Country !== "zz");
    },
    fileDetails() {
      return this.photos.map((photo) => {
        const file = photo.originalFile?.() || photo.Files?.[0];
        const width = file?.Width || photo.Width;
        const height = file?.Height || photo.Height;
        const fileName = this.showTitles && photo.Title ? photo.getOriginalName() : "";
        return {
          note: this.showCaptions && photo.Caption ? Util.balanceBidi(photo.Caption) : fileName,
          format: this.assetFormat(photo, file),
          dimensions: width && height ? width + " × " + height : "",
          size: file?.Size > 0 ? Util.formatBytes(file.Size) : "",
        };
      });
    },

    // sortedByEdited reports whether the pictures are sorted by their edit time.
    sortedByEdited() {
      return orderKey(this.filter?.order) === "edited";
    },
  },
  watch: {
    photos: {
      handler() {
        this.$nextTick(() => {
          this.observeItems();
        });
      },
      immediate: true,
    },
  },
  beforeCreate() {
    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        this.visibilitiesChanged(entries);
      },
      {
        rootMargin: "100% 0px",
      }
    );
  },
  beforeUnmount() {
    this.intersectionObserver.disconnect();
  },
  methods: {
    assetFormat(photo, file) {
      const extension = file?.FileType || (file?.Name || photo.FileName)?.match(/\.([a-z0-9]+)$/i)?.[1] || photo.Files?.[0]?.FileType || photo.Type || "";
      return Util.formatCodec(extension.toLowerCase());
    },
    hiddenReason(photo) {
      if (!photo || typeof photo.getHiddenReason !== "function") {
        return "";
      }

      return photo.getHiddenReason();
    },
    isSelected(m) {
      return PhotoClipboard.has(m);
    },
    observeItems() {
      if (this.$refs.items === undefined) {
        return;
      }

      /**
       * observing only every 5th item reduces the amount of time
       * spent computing intersection by 80%. me might render up to
       * 8 items more than required, but the time saved computing
       * intersections is far greater than the time lost rendering
       * a couple more items
       */
      for (let i = 0; i < this.$refs.items.length; i += 5) {
        this.intersectionObserver.observe(this.$refs.items[i]);
      }
    },
    elementIndexFromIntersectionObserverEntry(entry) {
      return parseInt(entry.target.getAttribute("data-index"));
    },
    visibilitiesChanged(entries) {
      const [smallestIndex, largestIndex] = virtualizationTools.updateVisibleElementIndices(
        this.visibleElementIndices,
        entries,
        this.elementIndexFromIntersectionObserverEntry
      );

      // we observe only every 5th item, so we increase the rendered
      // range here by 4 items in every directio just to be safe
      this.firstVisibleElementIndex = smallestIndex - 4;
      this.lastVisibleElementIndex = largestIndex + 4;
    },
    downloadFile(index) {
      $notify.success(this.$gettext("Downloading…"));

      const photo = this.photos[index];
      download(`${this.$config.apiUri}/dl/${photo.Hash}?t=${this.$config.downloadToken}`, photo.FileName);
    },
    onMouseDown(ev, index) {
      this.mouseDown.index = index;
      this.mouseDown.scrollY = window.scrollY;
      this.mouseDown.timeStamp = ev.timeStamp;
    },
    onClick(ev, index, select) {
      const longClick = this.mouseDown.index === index && ev.timeStamp - this.mouseDown.timeStamp > 400;
      const scrolled = this.mouseDown.scrollY - window.scrollY !== 0;

      if (!select && scrolled) {
        return;
      }

      ev.preventDefault();
      ev.stopPropagation();

      if (select !== false && (select || longClick || this.selectMode)) {
        if (longClick || ev.shiftKey) {
          this.selectRange(index);
        } else {
          this.toggle(this.photos[index]);
        }
      } else if (this.photos[index]) {
        this.openPhoto(index);
      }
    },
    onContextMenu(ev, index) {
      if (!this.$staticDemo && this.$isMobile) {
        ev.preventDefault();
        ev.stopPropagation();
        this.selectRange(index);
      }
    },
    toggle(photo) {
      this.$clipboard.toggle(photo);
    },
    selectRange(index) {
      this.$clipboard.addRange(index, this.photos);
    },
  },
};
</script>

<style scoped>
.asset-list,
.demo-list {
  container-type: inline-size;
  margin-inline: var(--library-gutter, 20px);
  padding-bottom: 56px;
}
.asset-list .v-table {
  background: transparent;
  font: 400 14px/1.4 var(--library-font, sans-serif);
  letter-spacing: -0.012em;
  font-variant-numeric: tabular-nums;
}
.asset-list .v-table .v-table__wrapper table {
  width: 100%;
  table-layout: fixed;
}
.asset-list .v-table .v-table__wrapper table :is(th, td) {
  box-sizing: border-box;
  padding-inline: 10px;
  min-width: 0;
  max-width: none;
  height: 88px;
  max-height: none;
  vertical-align: middle;
}
.asset-list .v-table .v-table__wrapper table th {
  height: 42px;
  color: rgba(var(--v-theme-on-background), 0.68);
  font-size: 13px;
  font-weight: 550;
}
.asset-list .v-table .v-table__wrapper .col-select {
  width: 42px;
  display: table-cell;
  text-align: center;
  padding-inline: 0;
}
.asset-list .col-select .input-select {
  width: 100%;
  height: 44px;
  top: auto;
  transform: none;
}
.asset-list .v-table .v-table__wrapper table .col-preview {
  width: 78px;
  padding: 10px 5px;
}
.asset-list .v-table .v-table__wrapper table td.col-preview .preview {
  width: 68px;
  height: 68px;
  border-radius: 11px;
}
.asset-list .v-table .v-table__wrapper table .col-auto {
  max-width: none;
  font-weight: 610;
  font-size: 16px;
  letter-spacing: -0.025em;
}
.asset-list .v-table .v-table__wrapper table th.col-auto {
  font-size: 13px;
  font-weight: 550;
}
.asset-list .col-format { width: 104px; }
.asset-list .col-dimensions { width: 140px; }
.asset-list .v-table .v-table__wrapper .col-taken { width: 128px; }
.asset-list .v-table .v-table__wrapper .col-md { width: 14%; }
.asset-list .v-table .v-table__wrapper .col-lg { width: 16%; }
.asset-list .v-table .v-table__wrapper table .col-xs {
  width: 44px;
  padding-inline: 0;
}
.asset-list .asset-note {
  color: inherit;
  opacity: 0.68;
  font-size: 13px;
  font-weight: 400;
  letter-spacing: -0.01em;
  margin-top: 3px;
}
.asset-list .compact-dimensions { display: none; }
.asset-list .col-preview .preview:focus-visible,
.asset-list td.meta-title:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}
@container (max-width: 1080px) {
  .asset-list .col-lg { display: none; }
}
@container (max-width: 880px) {
  .asset-list .col-md { display: none; }
}
@container (max-width: 720px) {
  .asset-list .col-taken { display: none; }
}
@container (max-width: 545px) {
  .asset-list .col-dimensions { display: none; }
  .asset-list .compact-dimensions { display: block; }
  .asset-list .v-table .v-table__wrapper table :is(th, td) {
    padding-inline: 4px;
  }
  .asset-list .v-table .v-table__wrapper table td { height: 74px; }
  .asset-list .v-table .v-table__wrapper table .col-preview {
    width: 54px;
    padding-inline: 2px;
  }
  .asset-list .v-table .v-table__wrapper table td.col-preview .preview {
    width: 50px;
    height: 50px;
  }
  .asset-list .v-table .v-table__wrapper table .col-select { width: 28px; padding: 0; }
  .asset-list .v-table .v-table__wrapper table .col-xs { width: 36px; }
  .asset-list .asset-note { font-size: 12px; }
  .asset-list .col-format { width: 88px; }
  .asset-list .v-table .v-table__wrapper table td.meta-title { font-size: 14px; }
}
.demo-row {
  display: grid;
  grid-template-columns: 68px minmax(0, 1fr) 148px 90px 100px 32px;
  gap: 16px;
  align-items: center;
  width: 100%;
  padding: 12px;
  text-align: start;
  color: inherit;
  font: 400 14px/1.4 var(--library-font, sans-serif);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.012em;
  border-block-end: 1px solid rgba(var(--v-theme-on-background), 0.1);
}
.demo-head {
  font-size: 13px;
  font-weight: 550;
  opacity: 0.7;
}
.demo-head :first-child {
  grid-column: span 2;
}
.demo-row.result {
  cursor: pointer;
  position: relative;
}
.demo-row.result:is(:hover, :focus-visible) {
  background: rgba(var(--v-theme-on-background), 0.045);
  border-radius: 12px;
}
.demo-row.result:has(.row-preview:focus-visible) {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}
.demo-thumb {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 11px;
}
.demo-info bdi {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.demo-info .meta-title {
  font-size: 16px;
  font-weight: 610;
  letter-spacing: -0.025em;
}
.demo-info .meta-caption {
  margin-top: 3px;
  opacity: 0.68;
}
.demo-details {
  display: contents;
}
.demo-format {
  grid-column: 4;
}
.demo-count {
  grid-column: 5;
  display: flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 3px 10px;
  border-radius: 20px;
  background: rgba(var(--v-theme-on-background), 0.065);
  font-weight: 540;
}
.demo-count i {
  font-size: 16px;
}
.row-preview {
  position: absolute;
  inset: 0 47px 0 0;
  z-index: 1;
  border-radius: 12px;
}
.demo-row .asset-inspect {
  grid-column: -2;
  opacity: 0.76;
}
.visually-hidden {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
@container (max-width: 740px) {
  .demo-head {
    display: none;
  }
  .demo-row {
    grid-template-columns: clamp(50px, 15cqw, 68px) minmax(0, 1fr) auto 32px;
    padding: 13px 0;
    gap: 3px 10px;
  }
  .demo-thumb {
    grid-row: 1 / span 2;
  }
  .demo-details {
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    grid-column: 2;
    font-size: 12px;
    opacity: 0.7;
  }
  .demo-count {
    grid-column: 3;
    grid-row: 1 / span 2;
    padding: 3px 7px;
    font-size: 13px;
  }
  .demo-info .meta-caption {
    font-size: 13px;
  }
  .demo-row .asset-inspect {
    grid-row: 1 / span 2;
  }
}
</style>
