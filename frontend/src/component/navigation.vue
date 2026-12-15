<template>
  <div id="p-navigation" :class="{ 'sidenav-visible': drawer, 'nav-demo': $staticDemo }">
    <template v-if="visible">
      <template v-if="$vuetify.display.smAndDown">
        <v-toolbar position="fixed" flat density="compact" color="navigation" class="nav-small" @click.stop.prevent>
          <v-btn
            ref="menuTrigger"
            icon
            variant="text"
            class="bg-transparent nav-logo nav-menu-toggle"
            :ripple="false"
            :aria-label="$gettext('Menu')"
            :title="$gettext('Menu')"
            aria-controls="library-navigation"
            :aria-expanded="!!drawer"
            @click.stop.prevent="toggleDrawer"
          >
            <span class="nav-menu-face" aria-hidden="true">
              <img :src="appIcon" alt="" width="26" height="26" :class="{ 'animate-hue': indexing }" />
              <svg width="10" height="6" viewBox="0 0 10 6" fill="none">
                <path d="m1 1 4 4 4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
          </v-btn>
          <v-toolbar-title class="nav-toolbar-title">
            <span v-if="$staticDemo" class="nav-mobile-brand">{{ appName }}</span>
            <span v-else :class="{ clickable: auth }" @click.stop.prevent.self="toggleDrawer">{{ mobileTitle }}</span>
          </v-toolbar-title>
          <a v-if="$staticDemo" href="/" class="demo-home" @click.stop>
            {{ $gettext("Exit demo") }}
            <v-icon icon="mdi-arrow-top-right" size="16"></v-icon>
          </a>
          <v-btn
            v-else
            icon="mdi-dots-vertical"
            variant="text"
            class="nav-mobile-menu-trigger elevation-0"
            :aria-label="$gettext('More')"
            :ripple="false"
            @click.stop.prevent="speedDial = true"
          ></v-btn>
        </v-toolbar>
      </template>
      <template v-else-if="!auth">
        <v-toolbar flat :density="$vuetify.display.smAndDown ? 'compact' : 'default'" color="navigation" class="nav-small">
          <v-btn icon variant="text" class="bg-transparent nav-logo">
            <img :src="appIcon" :alt="appName" />
          </v-btn>
          <v-toolbar-title class="nav-toolbar-title">
            {{ page.title }}
          </v-toolbar-title>
          <v-btn
            icon="mdi-dots-vertical"
            variant="text"
            class="nav-mobile-menu-trigger elevation-0"
            :aria-label="$gettext('More')"
            :ripple="false"
            @click.stop.prevent="speedDial = true"
          ></v-btn>
        </v-toolbar>
      </template>
      <v-navigation-drawer v-if="auth" id="library-navigation" v-model="drawer" :rail="isMini" color="navigation" class="nav-sidebar navigation">
        <div class="nav-container" @keydown.esc.exact="onDrawerEscape">
          <div class="navigation-home">
            <a ref="drawerHome" class="nav-logo" :href="siteUrl" :aria-label="appName" @click.stop.prevent="onHome">
              <img :src="appIcon" alt="" :class="{ 'animate-hue': indexing }" />
              <span v-if="!isMini" class="nav-toolbar-title">
                {{ appName }}
                <small v-if="$staticDemo && $vuetify.display.smAndDown" class="nav-demo-label">{{ $gettext("Read-only demo") }}</small>
              </span>
            </a>
            <v-btn
              v-if="!$vuetify.display.smAndDown && !isRestricted"
              :icon="rtl ? 'mdi-chevron-right' : 'mdi-chevron-left'"
              variant="text"
              size="small"
              class="nav-rail-toggle"
              :ripple="false"
              :title="railLabel"
              :aria-label="railLabel"
              :aria-expanded="!isMini"
              aria-controls="library-links"
              @click.stop.prevent="toggleIsMini()"
            ></v-btn>
            <v-btn
              v-else-if="$vuetify.display.smAndDown && !isMini"
              icon="mdi-close"
              variant="text"
              class="nav-minimize"
              :aria-label="$gettext('Close')"
              @click.stop.prevent="hideDrawer"
            ></v-btn>
          </div>

          <v-list id="library-links" nav class="nav-menu" bg-color="transparent" open-strategy="single" density="comfortable" :aria-label="$gettext('Library')">
            <!-- ASSETS SECTION -->
            <v-list-item
              v-if="isMini || $staticDemo"
              :to="{ name: 'browse' }"
              variant="text"
              class="nav-browse"
              :aria-label="$gettext('All Assets')"
              :ripple="false"
              @click.stop="closeMobileDrawer"
            >
              <v-icon v-if="isMini" class="ma-auto">mdi-view-grid-outline</v-icon>
              <template v-else>
                <v-list-item-title class="nav-menu-item">
                  <v-icon>mdi-view-grid-outline</v-icon>
                  <p class="nav-item-title">{{ $gettext('All Assets') }}</p>
                </v-list-item-title>
                <span v-if="!$staticDemo && config.count.all > 0" class="nav-count-item">{{ config.count.all }}</span>
              </template>
            </v-list-item>
            <div v-else class="nav-group">
              <v-list-item to="/browse" :active="browseActive" :aria-current="browseActive ? 'page' : 'false'" variant="text" class="nav-browse activator" @click.stop="">
                <v-list-item-title class="nav-menu-item">
                  <v-icon>mdi-view-grid-outline</v-icon>
                  <p class="nav-item-title">{{ $gettext('All Assets') }}</p>
                </v-list-item-title>
                <span v-if="config.count.all > 0" class="nav-count-item">{{ config.count.all }}</span>
              </v-list-item>

              <v-list-group>
                <template #activator="{ props, isOpen }">
                  <v-list-item
                    v-bind="props"
                    variant="text"
                    class="nav-browse"
                    :aria-label="$gettext('Asset Types')"
                    :aria-expanded="isOpen"
                  ></v-list-item>
                </template>

                <v-list-item :to="{ name: 'photos' }" variant="text" class="nav-photos" @click.stop="">
                  <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Images') }}</v-list-item-title>
                  <span v-show="config.count.photos > 0" class="nav-count-item">{{ config.count.photos }}</span>
                </v-list-item>

                <v-list-item :to="{ name: 'videos' }" variant="text" class="nav-videos" @click.stop="">
                  <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Videos') }}</v-list-item-title>
                  <span v-show="config.count.videos > 0" class="nav-count-item">{{ config.count.videos }}</span>
                </v-list-item>

                <v-list-item :to="{ name: 'browse', query: { q: 'documents' } }" exact variant="text" class="nav-documents" @click.stop="">
                  <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Documents') }}</v-list-item-title>
                  <span v-show="config.count.documents > 0" class="nav-count-item">{{ config.count.documents }}</span>
                </v-list-item>

                <v-list-item :to="{ name: 'browse', query: { q: 'vectors' } }" exact variant="text" class="nav-vectors" @click.stop="">
                  <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Vectors') }}</v-list-item-title>
                </v-list-item>

                <v-list-item v-show="config.count.audio > 0" :to="{ name: 'audio' }" variant="text" class="nav-audio" @click.stop="">
                  <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Audio') }}</v-list-item-title>
                  <span class="nav-count-item">{{ config.count.audio }}</span>
                </v-list-item>
              </v-list-group>
            </div>

            <hr class="nav-divider">
            <v-list-item
              v-for="section in sections"
              :key="section.id"
              :to="brandDestination(section.id)"
              :active="$route.name === 'brand_' + section.id"
              :class="['nav-brand', 'nav-brand-' + section.id]"
              :aria-label="section.title"
              :ripple="false"
              variant="text"
              @click.stop="closeMobileDrawer"
            >
              <v-icon v-if="isMini" :icon="section.icon" class="ma-auto"></v-icon>
              <v-list-item-title v-else class="nav-menu-item">
                <v-icon :icon="section.icon"></v-icon>
                <span class="nav-item-title">{{ section.title }}</span>
              </v-list-item-title>
            </v-list-item>

            <template v-if="!$staticDemo">
              <!-- ORGANIZE SECTION -->
              <hr class="nav-divider">

              <v-list-item to="/albums" variant="text" class="nav-albums" :aria-label="$gettext('Collections')" :ripple="false" @click.stop="">
                <v-icon v-if="isMini" class="ma-auto">mdi-folder-star-outline</v-icon>
                <template v-else>
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-folder-star-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('Collections') }}</p>
                  </v-list-item-title>
                  <span v-show="config.count.albums > 0" class="nav-count-item">{{ config.count.albums }}</span>
                </template>
              </v-list-item>

              <v-list-item to="/labels" variant="text" class="nav-labels" :aria-label="$gettext('Tags')" :ripple="false" @click.stop="">
                <v-icon v-if="isMini" class="ma-auto">mdi-tag-multiple-outline</v-icon>
                <template v-else>
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-tag-multiple-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('Tags') }}</p>
                  </v-list-item-title>
                  <span v-show="config.count.labels > 0" class="nav-count-item">{{ config.count.labels }}</span>
                </template>
              </v-list-item>

              <v-list-item :to="{ name: 'folders' }" variant="text" class="nav-folders" :aria-label="$gettext('Folders')" :ripple="false" @click.stop="">
                <v-icon v-if="isMini" class="ma-auto">mdi-folder-outline</v-icon>
                <template v-else>
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-folder-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('Folders') }}</p>
                  </v-list-item-title>
                  <span v-show="config.count.folders > 0" class="nav-count-item">{{ config.count.folders }}</span>
                </template>
              </v-list-item>

              <!-- WORKFLOW SECTION -->
              <hr class="nav-divider">

              <v-list-item to="/review" variant="text" class="nav-review" :aria-label="$gettext('In Review')" :ripple="false" @click.stop="">
                <v-icon v-if="isMini" class="ma-auto">mdi-clock-outline</v-icon>
                <template v-else>
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-clock-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('In Review') }}</p>
                  </v-list-item-title>
                  <span v-show="config.count.review > 0" class="nav-count-item">{{ config.count.review }}</span>
                </template>
              </v-list-item>

              <v-list-item :to="{ name: 'favorites' }" variant="text" class="nav-favorites" :aria-label="$gettext('Approved')" :ripple="false" @click.stop="">
                <v-icon v-if="isMini" class="ma-auto">mdi-check-circle-outline</v-icon>
                <template v-else>
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-check-circle-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('Approved') }}</p>
                  </v-list-item-title>
                  <span v-show="config.count.favorites > 0" class="nav-count-item">{{ config.count.favorites }}</span>
                </template>
              </v-list-item>

              <v-list-item to="/archive" variant="text" class="nav-archive" :aria-label="$gettext('Archived')" :ripple="false" @click.stop="">
                <v-icon v-if="isMini" class="ma-auto">mdi-archive-outline</v-icon>
                <template v-else>
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-archive-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('Archived') }}</p>
                  </v-list-item-title>
                  <span v-show="config.count.archived > 0" class="nav-count-item">{{ config.count.archived }}</span>
                </template>
              </v-list-item>

              <!-- LIBRARY SECTION -->
              <hr
                v-if="$config.feature('library') || (!config.disable.settings && $config.feature('settings')) || featMembership"
                class="nav-divider"
              >

              <v-list-item v-if="isMini && $config.feature('library')" :to="{ name: 'library_index' }" variant="text" class="nav-library" :aria-label="$gettext('Upload')" :ripple="false" @click.stop="">
                <v-icon class="ma-auto">mdi-cloud-upload-outline</v-icon>
              </v-list-item>
              <div v-else-if="!isMini && $config.feature('library')" class="nav-group">
                <v-list-item :to="{ name: 'library_index' }" variant="text" class="nav-library activator" :ripple="false" @click.stop="">
                  <v-list-item-title class="nav-menu-item">
                    <v-icon>mdi-cloud-upload-outline</v-icon>
                    <p class="nav-item-title">{{ $gettext('Upload') }}</p>
                  </v-list-item-title>
                </v-list-item>

                <v-list-group>
                  <template #activator="{ props, isOpen }">
                    <v-list-item
                      v-bind="props"
                      variant="text"
                      class="nav-library"
                      :aria-label="$gettext('Library')"
                      :aria-expanded="isOpen"
                    ></v-list-item>
                  </template>

                  <v-list-item v-show="$config.feature('files')" to="/index/files" variant="text" class="nav-originals" @click.stop="">
                    <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Files') }}</v-list-item-title>
                    <span v-show="config.count.files > 0 && canAccessPrivate" class="nav-count-item">{{ config.count.files }}</span>
                  </v-list-item>

                  <v-list-item :to="{ name: 'hidden' }" variant="text" class="nav-hidden" @click.stop="">
                    <v-list-item-title class="nav-menu-item menu-item">{{ $gettext('Hidden') }}</v-list-item-title>
                    <span v-show="config.count.hidden > 0" class="nav-count-item">{{ config.count.hidden }}</span>
                  </v-list-item>

                  <v-list-item v-show="$config.feature('logs')" :to="{ name: 'errors' }" variant="text" class="nav-errors" @click.stop="">
                    <v-list-item-title class="nav-menu-item menu-item">
                      {{ $gettext(`Errors`) }}
                    </v-list-item-title>
                  </v-list-item>
                </v-list-group>
              </div>

              <v-list-item
                v-if="canAdminister"
                to="/admin"
                :active="$route.name === 'admin'"
                variant="text"
                class="nav-administration"
                :aria-label="$gettext('Administration')"
                :title="isMini ? $gettext('Administration') : undefined"
                :ripple="false"
                @click.stop="closeMobileDrawer"
              >
                <v-icon v-if="isMini" class="ma-auto">mdi-account-cog-outline</v-icon>
                <v-list-item-title v-else class="nav-menu-item">
                  <v-icon>mdi-account-cog-outline</v-icon>
                  <span class="nav-item-title">{{ $gettext("Administration") }}</span>
                </v-list-item-title>
              </v-list-item>
              <template v-if="!config.disable.settings">
                <v-list-item
                  v-if="isMini"
                  v-show="$config.feature('settings')"
                  :to="{ name: 'settings' }"
                  variant="text"
                  class="nav-settings"
                  :aria-label="$gettext('Settings')"
                  :ripple="false"
                  @click.stop=""
                >
                  <v-icon class="ma-auto">mdi-cog-outline</v-icon>
                </v-list-item>
                <div v-else-if="!isMini" v-show="$config.feature('settings')" class="nav-group">
                  <v-list-item :to="{ name: 'settings' }" variant="text" class="nav-settings activator" @click.stop="">
                    <v-list-item-title class="nav-menu-item">
                      <v-icon>mdi-cog-outline</v-icon>
                      <p class="nav-item-title">
                        {{ $gettext(`Settings`) }}
                      </p>
                    </v-list-item-title>
                  </v-list-item>

                  <v-list-group>
                    <template #activator="{ props, isOpen }">
                      <v-list-item
                        v-bind="props"
                        variant="text"
                        class="nav-settings"
                        :aria-label="$gettext('Settings')"
                        :aria-expanded="isOpen"
                      ></v-list-item>
                    </template>

                    <v-list-item
                      v-if="canManageServices"
                      :to="{ path: '/settings/services' }"
                      :exact="false"
                      variant="text"
                      class="nav-services"
                      :ripple="false"
                      @click.stop=""
                    >
                      <v-list-item-title class="menu-item">
                        {{ $gettext(`Services`) }}
                      </v-list-item-title>
                    </v-list-item>

                    <v-list-item :to="{ name: 'license' }" :exact="true" variant="text" class="nav-license" :ripple="false" @click.stop="">
                      <v-list-item-title class="menu-item">
                        {{ $gettext(`License`) }}
                      </v-list-item-title>
                    </v-list-item>

                    <v-list-item
                      v-if="featUpgrade && !featMembership"
                      :to="{ name: 'upgrade' }"
                      variant="text"
                      class="nav-upgrade"
                      :exact="true"
                      :ripple="false"
                      @click.stop=""
                    >
                      <v-list-item-title class="menu-item">
                        {{ $gettext(`Upgrade`) }}
                      </v-list-item-title>
                    </v-list-item>

                    <v-list-item :to="{ name: 'about' }" :exact="true" variant="text" class="nav-about" :ripple="false" @click.stop="">
                      <v-list-item-title class="menu-item">
                        {{ $gettext(`About`) }}
                      </v-list-item-title>
                    </v-list-item>
                  </v-list-group>
                </div>
              </template>

              <v-list-item v-show="!auth" :to="{ name: 'login' }" variant="text" class="nav-login" @click.stop="">
                <v-list-item-title>
                  <v-icon>mdi-lock</v-icon>
                  {{ $gettext(`Login`) }}
                </v-list-item-title>
              </v-list-item>

              <v-list-item v-if="isMini && featMembership" :aria-label="isPro ? $gettext('Upgrade') : $gettext('Support Our Mission')" :to="{ name: 'upgrade' }" variant="text" class="nav-upgrade" @click.stop="">
                <v-icon v-if="isPro" class="ma-auto">mdi-check-decagram</v-icon>
                <v-icon v-else class="ma-auto">mdi-diamond</v-icon>
              </v-list-item>
              <v-list-item v-if="!isMini && featMembership" :to="{ name: 'upgrade' }" variant="text" class="nav-upgrade" @click.stop="">
                <v-list-item-title v-if="isPro" class="nav-menu-item">
                  <v-icon>mdi-check-decagram</v-icon>
                  <p class="nav-item-title">
                    {{ $gettext(`Upgrade`) }}
                  </p>
                </v-list-item-title>
                <v-list-item-title v-else class="nav-menu-item">
                  <v-icon>mdi-diamond</v-icon>
                  <p class="nav-item-title">
                    {{ $gettext(`Support Our Mission`) }}
                  </p>
                </v-list-item-title>
              </v-list-item>
            </template>
          </v-list>

          <div v-if="!$staticDemo && disconnected" class="nav-info connection-info clickable" @click.stop="showServerConnectionHelp">
            <div class="nav-info__underlay"></div>
            <div class="text-center">
              <v-icon icon="mdi-wifi-off" color="warning" size="21"></v-icon>
            </div>
            <div v-if="!isMini" class="text-start text-body-2">
              {{ $gettext(`Lost server connection`) }}
            </div>
          </div>
          <div v-else-if="!$staticDemo && !isMini && featUsage" class="nav-info usage-info clickable" @click.stop="showUsageInfo">
            <div class="nav-info__underlay"></div>
            <div class="nav-info__content">
              <v-progress-linear
                :model-value="config.usage.filesUsedPct"
                :color="config.usage.filesUsedPct > 95 ? 'error' : 'on-navigation'"
                height="4"
                max="100"
                min="0"
                width="100%"
                rounded
                :aria-label="$gettext('Storage')"
              ></v-progress-linear>
              <div class="text-caption opacity-85">
                {{
                  $gettext(`%{n} GB of %{q} GB used`, {
                    n: $util.gigaBytes(config.usage.filesUsed),
                    q: $util.gigaBytes(config.usage.filesTotal),
                  })
                }}
              </div>
            </div>
          </div>

          <div v-if="!$staticDemo && auth && !isPublic && !disconnected" class="nav-info user-info">
            <div class="nav-info__underlay"></div>
            <p-auth-menu @account="onAccount" @logout="onLogout">
              <div class="nav-user-avatar text-center my-1 mx-2">
                <img :src="userAvatarURL" :alt="accountInfo" :title="accountInfo" class="rounded-circle" />
              </div>
              <template v-if="!isMini">
                <div class="nav-user-text text-start mt-1 flex-grow-1">
                  <p class="text-body-2"><bdi>{{ $util.balanceBidi(displayName) }}</bdi></p>
                  <p class="text-caption opacity-70">{{ accountInfo }}</p>
                </div>
                <div class="text-center">
                  <v-btn icon="mdi-dots-vertical" variant="text" :elevation="0"></v-btn>
                </div>
              </template>
            </p-auth-menu>
          </div>
        </div>
      </v-navigation-drawer>
      <div v-if="!$staticDemo && config.legalInfo" id="legal-info">
        <span v-if="config.legalUrl" class="clickable" @click.stop.prevent="showLegalInfo()">{{ config.legalInfo }}</span>
        <span v-else>{{ config.legalInfo }}</span>
      </div>
    </template>
    <div v-if="!$staticDemo" id="mobile-menu" :class="{ active: speedDial }" @click.stop="speedDial = false">
      <div class="menu-content grow-top-end">
        <div class="menu-icons">
          <a v-if="auth && !isPublic" href="#" :title="$gettext('Sign Out')" class="menu-action navigation-logout" @click.prevent="onLogout">
            <v-icon>mdi-power</v-icon>
          </a>
          <a href="#" :title="$gettext('Reload')" class="menu-action nav-reload" @click.prevent="reloadApp">
            <v-icon>mdi-refresh</v-icon>
          </a>
          <router-link
            v-if="auth && $config.feature('account')"
            :to="{ name: 'settings_account' }"
            :title="$gettext('Account')"
            class="menu-action nav-account"
          >
            <v-icon>mdi-shield-account-variant</v-icon>
          </router-link>
          <router-link
            v-if="auth && $config.feature('settings') && !routeName('settings')"
            :to="{ name: 'settings' }"
            :title="$gettext('Settings')"
            class="menu-action nav-settings"
          >
            <v-icon>mdi-cog</v-icon>
          </router-link>
          <a
            v-if="auth && !config.readonly && $config.feature('upload')"
            href="#"
            :title="$gettext('Upload')"
            class="menu-action nav-upload"
            @click.prevent="openUpload()"
          >
            <v-icon>mdi-cloud-upload</v-icon>
          </a>
          <router-link v-if="!auth && !isPublic" :to="{ name: 'login' }" :title="$gettext('Login')" class="menu-action nav-login">
            <v-icon>mdi-login</v-icon>
          </router-link>
        </div>
        <div class="menu-actions">
          <div v-if="auth && !routeName('browse') && $config.feature('search')" class="menu-action nav-search">
            <router-link to="/browse">
              <v-icon>mdi-magnify</v-icon>
              {{ $gettext(`Search`) }}
            </router-link>
          </div>
          <div v-if="auth && !routeName('albums') && $config.feature('albums')" class="menu-action nav-albums">
            <router-link to="/albums">
              <v-icon>mdi-bookmark</v-icon>
              {{ $gettext(`Albums`) }}
            </router-link>
          </div>
          <div v-if="auth && canManagePeople && !routeName('people') && $config.feature('people')" class="menu-action nav-people">
            <router-link to="/people">
              <v-icon>mdi-account</v-icon>
              {{ $gettext(`People`) }}
            </router-link>
          </div>
          <div v-if="auth && canSearchPlaces && !routeName('places') && $config.feature('places')" class="menu-action nav-places">
            <router-link to="/places">
              <v-icon>mdi-map-marker</v-icon>
              {{ $gettext(`Places`) }}
            </router-link>
          </div>
          <div v-if="auth && !routeName('files') && $config.feature('files') && $config.feature('library')" class="menu-action nav-files">
            <router-link to="/index/files">
              <v-icon>mdi-folder</v-icon>
              {{ $gettext(`Files`) }}
            </router-link>
          </div>
          <div v-if="auth && !routeName('library_index') && $config.feature('library')" class="menu-action nav-index">
            <router-link :to="{ name: 'library_index' }">
              <v-icon>mdi-film</v-icon>
              {{ $gettext(`Index`) }}
            </router-link>
          </div>
          <div v-if="auth && !routeName('index') && $config.feature('library') && $config.feature('logs')" class="menu-action nav-logs">
            <router-link :to="{ name: 'library_logs' }">
              <v-icon>mdi-file-document</v-icon>
              {{ $gettext(`Logs`) }}
            </router-link>
          </div>
          <div class="menu-action nav-manual">
            <a :href="links.docs" target="_blank" rel="noopener">
              <v-icon>mdi-book-open-page-variant</v-icon>
              {{ $gettext(`User Guide`) }}
            </a>
          </div>
          <div v-if="featUpgrade" class="menu-action nav-upgrade">
            <router-link :to="{ name: 'upgrade' }">
              <v-icon v-if="isPro">mdi-check-decagram</v-icon>
              <v-icon v-else>mdi-diamond</v-icon>
              {{ $gettext(`Upgrade`) }}
            </router-link>
          </div>
          <div v-if="config.legalUrl" class="menu-action nav-legal">
            <a :href="config.legalUrl" target="_blank" rel="noopener">
              <v-icon>mdi-information</v-icon>
              {{ $gettext(`Legal Information`) }}
            </a>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import links from "common/links";
import { canManageSignIn } from "component/admin/access";
import { getAppStorage } from "common/storage";
import PAuthMenu from "component/auth/menu.vue";
import { brandSections } from "options/brand";
import { brandRoute } from "common/saved-brands";

const appStorage = getAppStorage();

export default {
  name: "PNavigation",
  components: {
    PAuthMenu,
  },
  data() {
    const appName = this.$config.getName();

    let appNameSuffix = "";
    let appNameParts = appName.split(" ");

    if (appNameParts.length > 1) {
      appNameSuffix = appNameParts.slice(1, 9).join(" ");
    }

    const canManagePhotos = this.$config.allow("photos", "manage");
    const canSeeUsage = this.$session.isAdmin() || (canManagePhotos && this.$config.feature("files"));
    const isDemo = this.$config.get("demo");
    const isPro = this.$config.isPro();
    const isPublic = this.$config.get("public");
    const isReadOnly = this.$config.get("readonly");
    const isRestricted = this.$config.deny("photos", "access_library");
    const isSuperAdmin = this.$session.isSuperAdmin();
    const tier = this.$config.getTier();

    return {
      links,
      canSearchPlaces: this.$config.allow("places", "search"),
      canAccessPrivate: !isRestricted && this.$config.allow("photos", "access_private"),
      canManagePhotos: canManagePhotos,
      canManagePeople: this.$config.allow("people", "manage"),
      canManageServices: this.$config.feature("services") && this.$config.allow("services", "manage"),
      appNameSuffix: appNameSuffix,
      appName: this.$config.getName(),
      appAbout: this.$config.getAbout(),
      appIcon: this.$config.getIcon(),
      siteUrl: this.$staticDemo ? this.$router.resolve({ name: "browse" }).href : this.$config.values.siteUrl,
      disconnected: this.$config.disconnected,
      indexing: false,
      drawer: null,
      featUpgrade: tier < 6 && isSuperAdmin && !isPublic && !isDemo,
      featMembership: tier < 3 && isSuperAdmin && !isPublic && !isDemo,
      featFiles: this.$config.feature("files"),
      featUsage: canSeeUsage && this.$config.values?.usage?.filesTotal,
      isRestricted: isRestricted,
      isMini: appStorage.getItem("navigation.mode") === "true" || isRestricted,
      isDemo: isDemo,
      isPro: isPro,
      isPublic: isPublic,
      isReadOnly: isReadOnly,
      isAdmin: this.$session.isAdmin(),
      isSuperAdmin: isSuperAdmin,
      isSponsor: this.$config.isSponsor(),
      isTest: this.$config.test,
      session: this.$session,
      config: this.$config.values,
      page: this.$config.page,
      user: this.$session.getUser(),
      speedDial: false,
      rtl: this.$isRtl,
      subscriptions: [],
    };
  },
  computed: {
    canAdminister() {
      return canManageSignIn(this.$config, this.$session, this.$staticDemo);
    },
    railLabel() {
      return this.isMini ? this.$gettext("Expand") : this.$gettext("Minimize");
    },
    sections() {
      return brandSections();
    },
    auth() {
      return this.session.auth || this.isPublic;
    },
    visible() {
      return !this.$route.meta.hideNav;
    },
    mobileTitle() {
      return this.$route.name === "browse" && this.page.title === "PhotoPrism" ? this.appName : this.page.title;
    },
    browseActive() {
      const search = this.$route.query?.q;
      return this.$route.name === "browse" && search !== "documents" && search !== "vectors";
    },
    displayName() {
      const user = this.$session.getUser();
      if (user) {
        return user.getDisplayName();
      }

      return this.$gettext("Unregistered");
    },
    userAvatarURL() {
      return this.$session.getUser().getAvatarURL("tile_50", this.$config);
    },
    accountInfo() {
      const user = this.$session.getUser();
      if (user) {
        return user.getAccountInfo();
      }

      return this.$gettext("Account");
    },
  },
  created() {
    this.subscriptions.push(this.$event.subscribe("index", this.onIndex));
    this.subscriptions.push(this.$event.subscribe("import", this.onIndex));
  },
  beforeUnmount() {
    for (let i = 0; i < this.subscriptions.length; i++) {
      this.$event.unsubscribe(this.subscriptions[i]);
    }
  },
  methods: {
    // Preserve an explicit kit only while browsing private brand resources.
    brandDestination(id) {
      const route = this.$route;
      const uid = route?.query?.brand;
      const carry = !this.$staticDemo && typeof route?.name === "string" && route.name.startsWith("brand_") &&
        typeof uid === "string" && /^b[a-z0-9]{15}$/.test(uid);
      return brandRoute(id, carry ? uid : undefined);
    },
    routeName(name) {
      if (!name || !this.$route.name) {
        return false;
      }

      return this.$route.name.startsWith(name);
    },
    reloadApp() {
      this.$notify.info(this.$gettext("Reloading…"));
      this.$notify.blockUI();
      setTimeout(() => window.location.reload(), 100);
    },
    openUpload() {
      this.$event.publish("dialog.upload");
    },
    onHome(ev) {
      if (this.$staticDemo) {
        this.closeMobileDrawer();
        this.$router.push({ name: "browse" });
        return;
      }

      if (this.$vuetify.display.smAndDown) {
        this.toggleDrawer(ev);
        return;
      }

      if (this.$route.name !== "home") {
        this.$router.push({ name: "home" });
      }
    },
    closeMobileDrawer() {
      if (this.$vuetify.display.smAndDown && this.drawer) {
        this.hideDrawer();
      }
    },
    showDrawer() {
      if (this.auth) {
        this.drawer = true;
        this.isMini = this.isRestricted;
        this.$nextTick(() => this.$refs.drawerHome?.focus({ preventScroll: true }));
      }
    },
    onDrawerEscape(ev) {
      if (this.drawer && this.$vuetify.display.smAndDown && !ev.defaultPrevented) {
        ev.stopPropagation();
        this.hideDrawer();
      }
    },
    hideDrawer() {
      if (this.auth) {
        this.drawer = false;
        this.isMini = this.isRestricted;
        this.$refs.menuTrigger?.$el?.focus({ preventScroll: true });
      }
    },
    toggleDrawer(ev) {
      if (!ev || ev.target === undefined) {
        return;
      }

      if (this.$vuetify.display.smAndDown) {
        if (this.drawer) {
          this.hideDrawer();
        } else {
          this.showDrawer();
        }
      } else {
        this.toggleIsMini();
      }
    },
    toggleIsMini() {
      if (this.isRestricted) {
        return;
      }

      this.isMini = !this.isMini;
      appStorage.setItem("navigation.mode", `${this.isMini}`);
    },
    showUsageInfo() {
      this.$router.push({ path: "/index/files" });
    },
    showServerConnectionHelp() {
      this.$router.push({ path: "/help/websockets" });
    },
    showLegalInfo() {
      if (this.config.legalUrl) {
        this.$util.openExternalUrl(this.config.legalUrl);
      } else {
        this.$router.push({ name: "about" });
      }
    },
    // onAccount opens the account settings tab, falling back to general settings
    // when the account feature is unavailable.
    onAccount() {
      this.$router.push({ name: this.$config.feature("account") ? "settings_account" : "settings" });
    },
    onLogout() {
      this.$session.logoutEverywhere();
    },
    onIndex(ev) {
      if (!ev) {
        return;
      }

      const type = ev.split(".")[1];

      switch (type) {
        case "file":
        case "folder":
        case "indexing":
          this.indexing = true;
          break;
        case "completed":
          this.indexing = false;
          break;
      }
    },
  },
};
</script>
