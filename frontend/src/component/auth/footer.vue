<template>
  <div class="auth-footer">
    <footer>
      <v-row class="pa-0 ma-0 align-start">
        <v-col class="pa-0 text-subtitle-2 text-selectable text-center text-sm-start" :class="{ 'hidden-xs': loginInfo || legalInfo || caption }">
          <span class="footer-text">Powered by PhotoPrism® · AGPL-3.0</span>
        </v-col>
        <v-col v-if="loginInfo" xs="12" class="pa-0 text-subtitle-2 text-center text-sm-end">
          <a v-if="legalUrl" :href="legalUrl" target="_blank" rel="noopener" class="text-link">{{ loginInfo }}</a>
          <span v-else>{{ loginInfo }}</span>
        </v-col>
        <v-col v-else-if="legalInfo" xs="12" class="pa-0 text-subtitle-2 text-center text-sm-end">
          <a v-if="legalUrl" :href="legalUrl" target="_blank" rel="noopener" class="text-link">{{ legalInfo }}</a>
          <span v-else>{{ legalInfo }}</span>
        </v-col>
        <v-col v-else-if="caption" xs="12" class="pa-0 text-subtitle-2 text-selectable text-center text-sm-end">
          <strong>{{ caption }}</strong>
        </v-col>
      </v-row>
    </footer>
  </div>
</template>
<script>
export default {
  name: "PAuthFooter",
  data() {
    const { siteCaption, siteTitle, legalUrl, legalInfo, loginInfo } = this.$config.values;
    // Keep custom captions without repeating the wordmark or the upstream default tagline.
    const caption = siteCaption || siteTitle;
    return {
      caption: ["AI-Powered Photos App", "Digital Asset Management", "Digital asset management", "BrandPrism"].includes(caption) ? "" : caption,
      legalUrl,
      legalInfo,
      loginInfo,
    };
  },
};
</script>
<style lang="scss" scoped>
.auth-footer {
  .footer-text {
    font-size: 0.75rem;
    color: rgb(var(--v-theme-secondary));
    letter-spacing: 0.02em;
  }
}
</style>
