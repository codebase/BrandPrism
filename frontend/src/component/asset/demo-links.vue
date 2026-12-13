<template>
  <nav class="demo-nav" :aria-label="$gettext('Demo')">
    <span>{{ $gettext("Read-only demo") }}</span>
    <a href="/" class="demo-home">
      {{ $gettext("Exit demo") }}
      <v-icon icon="mdi-arrow-top-right" size="16"></v-icon>
    </a>
  </nav>
</template>

<style scoped>
.demo-nav,
.demo-home {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}
.demo-nav {
  gap: 16px;
  font-size: 13px;
}
.demo-nav span {
  color: rgba(var(--v-theme-on-background), 0.66);
}
.demo-nav .demo-home {
  gap: 3px;
  color: inherit;
  text-decoration: none;
  font-weight: 600;
  min-height: 44px;
}
.demo-nav .demo-home:hover {
  text-decoration: underline;
}
@media (max-width: 1080px) {
  .demo-nav span { display: none; }
}
</style>
