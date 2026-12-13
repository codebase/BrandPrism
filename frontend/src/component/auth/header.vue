<template>
  <div class="auth-header">
    <div id="auth-logo" class="logo text-center">
      <img :src="$config.getLoginIcon()" width="60" height="60" alt="" />
      <h1 class="brandprism-title">BrandPrism</h1>
      <p class="brandprism-subtitle">Digital Asset Management</p>
    </div>
  </div>
</template>
<script>
export default {
  name: "PAuthHeader",
};
</script>
<style scoped>
.auth-header {
  margin: 8px auto 28px;
}

.auth-header img {
  display: block;
  object-fit: contain;
  margin: 0 auto 14px;
}

.brandprism-title {
  margin: 0;
  font-size: 2rem;
  font-weight: 650;
  line-height: 1.15;
  letter-spacing: -0.04em;
}

.brandprism-subtitle {
  margin: 6px 0 0;
  color: rgb(var(--v-theme-secondary));
  font-size: 0.875rem;
}
</style>
