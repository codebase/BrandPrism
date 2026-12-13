<template>
  <div class="p-photos p-photo-view-mosaic" :class="{ 'p-photo-view-masonry': masonry }">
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
          <template v-if="!isSharedView">
            {{ $gettext(`In case pictures you expect are missing, please rescan your library and wait until indexing has been completed.`) }}
            <template v-if="$config.feature('review')">
              {{ $gettext(`Non-photographic and low-quality images require a review before they appear in search results.`) }}
            </template>
          </template>
        </div>
      </v-alert>
    </div>
    <div
      v-else
      class="search-results photo-results mosaic-view"
      :class="{ 'select-results': selectMode, 'v-row': !masonry, 'masonry-view': masonry }"
      :style="masonry ? { height: layout.height + 'px' } : null"
    >
      <div
        v-for="(m, index) in photos"
        :key="masonry ? index : m.ID"
        ref="items"
        :class="masonry ? 'masonry-tile' : 'v-col-4 v-col-sm-3 v-col-md-2 v-col-lg-1'"
        :data-index="index"
        :style="masonry ? layout.tiles[index] : null"
      >
        <!--
         The following div is the layout + size container. It makes the browser not
         re-layout all elements in the list when the children of one of them changes
        -->
        <div class="result-container">
          <div
            v-if="masonry ? !visibleElementIndices.has(index) : index < firstVisibleElementIndex || index > lastVisibleElementIndex"
            :data-id="m.ID"
            :data-uid="m.UID"
            class="media result preview placeholder"
          />
          <div
            v-else
            :data-id="m.ID"
            :data-uid="m.UID"
            :title="showTitles && m.Title ? m.Title : m.getOriginalName()"
            :style="{ backgroundImage: 'url(' + m.thumbnailUrl(thumbnailSize) + ')' }"
            :class="m.classes()"
            class="media result preview"
            @contextmenu.stop="onContextMenu($event, index)"
            @touchstart.passive="input.touchStart($event, index)"
            @touchend.stop="onClick($event, index)"
            @mousedown.stop="input.mouseDown($event, index)"
            @click.stop.prevent="onClick($event, index)"
            @mouseover="playLive(m)"
            @mouseleave="pauseLive(m)"
          >
            <div class="preview__overlay"></div>
            <p-variant-badge v-if="$staticDemo && m.Variants?.length > 1" :count="m.Variants.length" @open="openPhoto(index)" />
            <asset-inspect-button v-if="inspectPhoto && !selectMode" :title="m.Title || m.getOriginalName()" @inspect="inspectPhoto(index)" />
            <div v-if="m.Type === 'live' || m.Type === 'animated'" class="live-player">
              <video :id="'live-player-' + m.ID" :key="m.UID" width="224" height="224" preload="none" loop muted playsinline>
                <source :type="m.videoContentType()" :src="m.videoUrl()" />
              </video>
            </div>

            <button
              v-if="(m.Type !== 'image' && m.Type !== 'video') || selectMode || m.isStack()"
              class="input-open"
              @touchstart.stop="input.touchStart($event, index)"
              @touchend.stop="onOpen($event, index, !isSharedView)"
              @touchmove.stop
              @click.stop.prevent="onOpen($event, index, !isSharedView)"
            >
              <i v-if="m.Type === 'raw'" class="action-raw mdi mdi-raw" :title="$gettext('RAW')" />
              <i v-else-if="m.Type === 'live'" class="action-live" :title="$gettext('Live')"><icon-live-photo /></i>
              <i v-else-if="m.Type === 'animated'" class="mdi mdi-file-gif-box" :title="$gettext('Animated')" />
              <i v-else-if="m.Type === 'vector'" class="action-vector mdi mdi-vector-polyline" :title="$gettext('Vector')"></i>
              <i v-else-if="m.Type === 'document'" class="action-document mdi mdi-file-pdf-box" :title="$gettext('Document')" />
              <i v-else-if="m.Type === 'image' && !selectMode" class="mdi mdi-camera-burst" :title="$gettext('Stack')" />
              <i v-else class="mdi mdi-magnify-plus-outline" :title="$gettext('View')" />
            </button>

            <div class="preview-details">
              <div v-if="!isSharedView && hidePrivate && m.Private" class="info-icon"><i class="mdi mdi-lock" /></div>
              <div v-if="m.Type === 'video'" :title="$gettext('Video')" class="info-text">
                {{ m.getDurationInfo() }}
              </div>
            </div>

            <!--
              We'd usually use v-if here to only render the button if needed.
              Because the button is supposed to be visible when the result is
              being hovered over, implementing the v-if would require the use of
              a <v-hover> element around the result.

              Because rendering the plain HTML-Button is faster than rendering
              the v-hover component we instead hide the button by default and
              use css to show it when it is being hovered.
            -->
            <button
              v-if="!$staticDemo"
              class="input-select"
              @mousedown.stop="input.mouseDown($event, index)"
              @touchstart.stop="input.touchStart($event, index)"
              @touchend.stop="onSelect($event, index)"
              @touchmove.stop.prevent
              @click.stop.prevent="onSelect($event, index)"
            >
              <i class="mdi mdi-check-circle select-on" />
              <i class="mdi mdi-circle-outline select-off" />
            </button>

            <button
              v-if="!isSharedView && featFavorites"
              class="input-favorite"
              @touchstart.stop="input.touchStart($event, index)"
              @touchend.stop="toggleLike($event, index)"
              @touchmove.stop
              @click.stop.prevent="toggleLike($event, index)"
            >
              <i v-if="m.Favorite" class="mdi mdi-star text-favorite favorite-on" />
              <i v-else class="mdi mdi-star-outline favorite-off" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<script>
import { orderKey } from "common/sort";
import { Input, InputInvalid, ClickShort, ClickLong } from "common/input";
import { virtualizationTools } from "common/virtualization-tools";
import { masonryLayout } from "common/masonry";
import PVariantBadge from "component/asset/variant-badge.vue";
import AssetInspectButton from "component/asset/inspect-button.vue";
import IconLivePhoto from "component/icon/live-photo.vue";

export default {
  name: "PPhotoViewMosaic",
  components: {
    IconLivePhoto,
    PVariantBadge,
    AssetInspectButton,
  },
  props: {
    inspectPhoto: { type: Function, default: null },
    masonry: Boolean,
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
    const input = new Input();
    const debug = this.$config.get("debug");
    const trace = this.$config.get("trace");
    const settings = this.$config.getSettings();
    const showTitles = settings.search.showTitles;
    const showCaptions = settings.search.showCaptions;

    return {
      input,
      debug,
      trace,
      showTitles,
      showCaptions,
      hidePrivate: this.$config.getSettings().features.private,
      featFavorites: settings.features.favorites,
      firstVisibleElementIndex: 0,
      lastVisibleElementIndex: 0,
      visibleElementIndices: new Set(),
      gridWidth: 0,
    };
  },
  computed: {
    layout() {
      return masonryLayout(this.photos, this.gridWidth);
    },
    thumbnailSize() {
      if (!this.masonry) {
        return "tile_224";
      }
      return this.$staticDemo && this.$config.values.masonryPreview === "width_400" ? "width_400" : "fit_720";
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
  created() {
    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        this.visibilitiesChanged(entries);
      },
      {
        rootMargin: this.masonry ? Math.min(1500, Math.round(window.innerHeight * 1.5)) + "px 0px" : "50% 0px",
      }
    );
  },
  mounted() {
    if (this.masonry) {
      // The sidebar can resize the grid without changing the window size.
      this.gridWidth = this.$el.clientWidth;
      this.resizeObserver = new ResizeObserver(([entry]) => {
        this.gridWidth = entry.contentRect.width;
      });
      this.resizeObserver.observe(this.$el);
    }
  },
  beforeUnmount() {
    this.resizeObserver?.disconnect();
    this.intersectionObserver.disconnect();
  },
  methods: {
    observeItems() {
      if (this.$refs.items === undefined) {
        return;
      }

      // Uniform squares can sample every fifth tile. Tall images can span
      // several rows, so Masonry tracks the individual intersecting tiles.
      const step = this.masonry ? 1 : 5;
      for (let i = 0; i < this.$refs.items.length; i += step) {
        this.intersectionObserver.observe(this.$refs.items[i]);
      }
    },
    elementIndexFromIntersectionObserverEntry(entry) {
      return parseInt(entry.target.getAttribute("data-index"));
    },
    visibilitiesChanged(entries) {
      if (this.masonry) {
        for (const entry of entries) {
          const index = this.elementIndexFromIntersectionObserverEntry(entry);
          if (entry.isIntersecting) {
            this.visibleElementIndices.add(index);
          } else {
            this.visibleElementIndices.delete(index);
          }
        }
        return;
      }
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
    livePlayer(photo) {
      return document.querySelector("#live-player-" + photo.ID);
    },
    playLive(photo) {
      const player = this.livePlayer(photo);
      if (player) {
        try {
          // Calling pause() before a play promise has been resolved may result in an error,
          // see https://developer.chrome.com/blog/play-request-was-interrupted.
          const playPromise = player.play();
          if (playPromise !== undefined) {
            playPromise.catch((err) => {
              if (this.trace && err && err.message) {
                // Ignore this error, or uncomment the following line to log it.
                // console.debug(err.message);
              }
            });
          }
        } catch {
          // Ignore.
        }
      }
    },
    pauseLive(photo) {
      const player = this.livePlayer(photo);
      if (player) {
        try {
          // Calling pause() before a play promise has been resolved may result in an error,
          // see https://developer.chrome.com/blog/play-request-was-interrupted.
          if (!player.paused) {
            player.pause();
          }
        } catch (e) {
          if (this.trace) {
            console.log(e);
          }
        }
      }
    },
    toggleLike(ev, index) {
      const inputType = this.input.eval(ev, index);

      if (inputType !== ClickShort) {
        return;
      }

      const photo = this.photos[index];

      if (!photo) {
        return;
      }

      photo.toggleLike();
    },
    onSelect(ev, index) {
      const inputType = this.input.eval(ev, index);

      if (inputType !== ClickShort) {
        return;
      }

      if (ev.shiftKey) {
        this.selectRange(index);
      } else {
        this.toggle(this.photos[index]);
      }
    },
    toggle(photo) {
      this.$clipboard.toggle(photo);
      this.$forceUpdate();
    },
    onOpen(ev, index, showMerged) {
      const inputType = this.input.eval(ev, index);

      if (inputType !== ClickShort) {
        return;
      }

      this.openPhoto(index, showMerged);
    },
    onClick(ev, index) {
      const inputType = this.input.eval(ev, index);
      const longClick = inputType === ClickLong;

      if (inputType === InputInvalid) {
        return;
      }

      if (!this.$staticDemo && (longClick || this.selectMode)) {
        if (longClick || ev.shiftKey) {
          this.selectRange(index);
        } else {
          this.toggle(this.photos[index]);
        }
      } else {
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
    selectRange(index) {
      this.$clipboard.addRange(index, this.photos);
      this.$forceUpdate();
    },
  },
};
</script>

<style scoped>
.p-photo-view-masonry {
  margin-inline: var(--library-gutter, 10px);
  padding-bottom: 56px;
}
.masonry-view {
  position: relative;
}
.masonry-view .masonry-tile {
  position: absolute;
  padding: 0;
}
.masonry-view .result-container,
.masonry-view .result.preview {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
  background-size: contain;
  border-radius: clamp(9px, 1vw, 15px);
}
</style>
