<template>
  <div class="auth-header">
    <div id="auth-logo" class="logo text-center">
      <div class="brandprism-logo">
        <div class="logo-glow"></div>
        <svg width="80" height="80" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
          <g><g><g><path fill="#a78bfa" d="M80.5,69l-47.2,59l47.2,59c26,32.5,47.4,59,47.7,58.9c0.2-0.1,21.6-26.7,47.5-59l47.1-58.9l-47.2-59c-25.9-32.5-47.3-59-47.6-59C127.9,10,106.4,36.6,80.5,69z M116.3,80.7c-6.4,25.7-11.7,46.9-11.7,47.1c0,0.2,10.7,0.3,23.7,0.3c18.8,0,23.7,0.2,23.5,0.7c-0.2,0.4-5.5,21.7-11.9,47.3c-6.4,25.7-11.7,46.7-11.9,46.7c-0.2,0-5.4-20.5-11.6-45.6c-6.2-25-11.6-46.3-11.9-47.3l-0.5-1.8L80.4,128l-23.7-0.2l35.4-47.2c19.5-26,35.6-47.2,35.7-47C128,33.7,122.8,54.9,116.3,80.7z"/></g></g></g>
        </svg>
      </div>
      <h1 class="brandprism-title">BrandPrism</h1>
      <p class="brandprism-subtitle">Digital Asset Management</p>
    </div>
  </div>
</template>
<script>
export default {
  name: "PAuthHeader",
  props: {},
  data() {
    return {
      sponsor: this.$config.isSponsor(),
      config: this.$config.values,
      rtl: this.$isRtl,
    };
  },
  methods: {},
};
</script>
<style lang="scss" scoped>
.auth-header {
  .brandprism-logo {
    position: relative;
    margin-bottom: 28px;
    display: inline-block;

    .logo-glow {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: 160px;
      height: 160px;
      background: radial-gradient(circle, rgba(167, 139, 250, 0.3) 0%, rgba(139, 92, 246, 0.15) 40%, transparent 70%);
      filter: blur(24px);
      pointer-events: none;
      animation: pulse 4s ease-in-out infinite;
    }

    svg {
      position: relative;
      z-index: 1;
      filter: drop-shadow(0 4px 24px rgba(167, 139, 250, 0.5));
    }
  }

  .brandprism-title {
    font-family: 'SF Pro Display', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-size: 2.5rem;
    font-weight: 700;
    background: linear-gradient(135deg, #ffffff 0%, rgba(255, 255, 255, 0.85) 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
    margin: 0 0 8px 0;
    letter-spacing: -0.02em;
  }

  .brandprism-subtitle {
    font-family: 'SF Pro Text', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-size: 0.75rem;
    font-weight: 500;
    color: rgba(167, 139, 250, 0.6);
    margin: 0;
    letter-spacing: 0.2em;
    text-transform: uppercase;
  }
}

@keyframes pulse {
  0%, 100% {
    opacity: 0.6;
    transform: translate(-50%, -50%) scale(1);
  }
  50% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.1);
  }
}
</style>
