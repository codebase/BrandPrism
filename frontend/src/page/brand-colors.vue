<template>
  <div class="p-page p-page-brand-colors">
    <v-toolbar flat color="secondary" class="page-toolbar">
      <v-toolbar-title>
        <span class="text-subtitle-1">Brand Colors</span>
      </v-toolbar-title>
    </v-toolbar>

    <v-container fluid class="pa-6">
      <!-- Brand Purple Palette -->
      <div class="color-section mb-8">
        <h2 class="section-title mb-4">
          <v-icon class="mr-2">mdi-palette</v-icon>
          Brand Purple
        </h2>
        <p class="section-description mb-4">Primary brand color palette. Click any swatch to copy the hex value.</p>

        <div class="color-grid">
          <div
            v-for="color in purplePalette"
            :key="color.name"
            class="color-swatch"
            :style="{ backgroundColor: color.hex }"
            @click="copyColor(color.hex)"
          >
            <div class="swatch-info" :class="{ 'dark-text': color.lightText }">
              <span class="swatch-name">{{ color.name }}</span>
              <span class="swatch-hex">{{ color.hex }}</span>
            </div>
            <v-icon
              v-if="copiedColor === color.hex"
              class="copy-indicator"
              :class="{ 'dark-text': color.lightText }"
            >
              mdi-check
            </v-icon>
          </div>
        </div>
      </div>

      <!-- Surface Colors -->
      <div class="color-section mb-8">
        <h2 class="section-title mb-4">
          <v-icon class="mr-2">mdi-rectangle</v-icon>
          Surfaces
        </h2>
        <p class="section-description mb-4">Background and surface colors for UI elements.</p>

        <div class="color-grid">
          <div
            v-for="color in surfacePalette"
            :key="color.name"
            class="color-swatch"
            :style="{ backgroundColor: color.hex }"
            @click="copyColor(color.hex)"
          >
            <div class="swatch-info">
              <span class="swatch-name">{{ color.name }}</span>
              <span class="swatch-hex">{{ color.hex }}</span>
            </div>
            <v-icon v-if="copiedColor === color.hex" class="copy-indicator">mdi-check</v-icon>
          </div>
        </div>
      </div>

      <!-- Semantic Colors -->
      <div class="color-section mb-8">
        <h2 class="section-title mb-4">
          <v-icon class="mr-2">mdi-message-alert</v-icon>
          Semantic
        </h2>
        <p class="section-description mb-4">Colors for states and feedback.</p>

        <div class="color-grid">
          <div
            v-for="color in semanticPalette"
            :key="color.name"
            class="color-swatch"
            :style="{ backgroundColor: color.hex }"
            @click="copyColor(color.hex)"
          >
            <div class="swatch-info" :class="{ 'dark-text': color.lightText }">
              <span class="swatch-name">{{ color.name }}</span>
              <span class="swatch-hex">{{ color.hex }}</span>
            </div>
            <v-icon
              v-if="copiedColor === color.hex"
              class="copy-indicator"
              :class="{ 'dark-text': color.lightText }"
            >
              mdi-check
            </v-icon>
          </div>
        </div>
      </div>

      <!-- CSS Variables Reference -->
      <div class="color-section">
        <h2 class="section-title mb-4">
          <v-icon class="mr-2">mdi-code-braces</v-icon>
          CSS Variables
        </h2>
        <p class="section-description mb-4">Use these CSS variables in your styles.</p>

        <v-card class="code-card">
          <pre class="code-block"><code>:root {
  /* Primary Purple Scale */
  --bp-purple-50: #f5f3ff;
  --bp-purple-100: #ede9fe;
  --bp-purple-200: #ddd6fe;
  --bp-purple-300: #c4b5fd;
  --bp-purple-400: #a78bfa;
  --bp-purple-500: #8b5cf6;
  --bp-purple-600: #7c3aed;
  --bp-purple-700: #6d28d9;
  --bp-purple-800: #5b21b6;
  --bp-purple-900: #4c1d95;

  /* Main Brand Colors */
  --bp-primary: #a78bfa;
  --bp-primary-light: #c4b5fd;
  --bp-primary-dark: #8b5cf6;

  /* Surfaces */
  --bp-surface: #0f0a1a;
  --bp-surface-light: #1a1425;
  --bp-surface-elevated: #231c30;
}</code></pre>
        </v-card>
      </div>
    </v-container>

    <v-snackbar v-model="showSnackbar" :timeout="2000" color="primary">
      Copied {{ copiedColor }} to clipboard
    </v-snackbar>
  </div>
</template>

<script>
export default {
  name: "PPageBrandColors",
  data() {
    return {
      copiedColor: null,
      showSnackbar: false,
      purplePalette: [
        { name: "Purple 50", hex: "#f5f3ff", lightText: true },
        { name: "Purple 100", hex: "#ede9fe", lightText: true },
        { name: "Purple 200", hex: "#ddd6fe", lightText: true },
        { name: "Purple 300", hex: "#c4b5fd", lightText: true },
        { name: "Purple 400", hex: "#a78bfa", lightText: false },
        { name: "Purple 500", hex: "#8b5cf6", lightText: false },
        { name: "Purple 600", hex: "#7c3aed", lightText: false },
        { name: "Purple 700", hex: "#6d28d9", lightText: false },
        { name: "Purple 800", hex: "#5b21b6", lightText: false },
        { name: "Purple 900", hex: "#4c1d95", lightText: false },
      ],
      surfacePalette: [
        { name: "Surface", hex: "#0f0a1a", lightText: false },
        { name: "Surface Light", hex: "#1a1425", lightText: false },
        { name: "Surface Elevated", hex: "#231c30", lightText: false },
        { name: "Surface Card", hex: "#2d2440", lightText: false },
      ],
      semanticPalette: [
        { name: "Success", hex: "#10b981", lightText: false },
        { name: "Warning", hex: "#f59e0b", lightText: true },
        { name: "Error", hex: "#ef4444", lightText: false },
        { name: "Info", hex: "#3b82f6", lightText: false },
      ],
    };
  },
  methods: {
    async copyColor(hex) {
      try {
        await navigator.clipboard.writeText(hex);
        this.copiedColor = hex;
        this.showSnackbar = true;
        setTimeout(() => {
          this.copiedColor = null;
        }, 2000);
      } catch (err) {
        console.error("Failed to copy:", err);
      }
    },
  },
};
</script>

<style lang="scss" scoped>
.p-page-brand-colors {
  .section-title {
    font-size: 1.25rem;
    font-weight: 600;
    color: #fff;
    display: flex;
    align-items: center;
  }

  .section-description {
    font-size: 0.875rem;
    color: rgba(255, 255, 255, 0.6);
  }

  .color-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 16px;
  }

  .color-swatch {
    position: relative;
    height: 120px;
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.2s ease;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.1);

    &:hover {
      transform: translateY(-4px);
      box-shadow: 0 12px 24px rgba(0, 0, 0, 0.3);
    }

    &:active {
      transform: translateY(-2px);
    }

    .swatch-info {
      padding: 12px;
      background: linear-gradient(transparent, rgba(0, 0, 0, 0.4));
      color: #fff;

      &.dark-text {
        color: #1a1a2e;
        background: linear-gradient(transparent, rgba(255, 255, 255, 0.3));
      }
    }

    .swatch-name {
      display: block;
      font-size: 0.75rem;
      font-weight: 600;
      margin-bottom: 2px;
    }

    .swatch-hex {
      display: block;
      font-size: 0.8rem;
      font-family: 'SF Mono', Monaco, 'Courier New', monospace;
      opacity: 0.9;
    }

    .copy-indicator {
      position: absolute;
      top: 12px;
      right: 12px;
      color: #fff;
      background: rgba(0, 0, 0, 0.3);
      border-radius: 50%;
      padding: 4px;

      &.dark-text {
        color: #1a1a2e;
        background: rgba(255, 255, 255, 0.5);
      }
    }
  }

  .code-card {
    background: #1a1425 !important;
    border: 1px solid rgba(167, 139, 250, 0.1);
    border-radius: 12px;
    overflow: hidden;
  }

  .code-block {
    margin: 0;
    padding: 20px;
    overflow-x: auto;
    font-family: 'SF Mono', Monaco, 'Courier New', monospace;
    font-size: 0.8rem;
    line-height: 1.6;
    color: #c4b5fd;
    background: transparent;

    code {
      color: inherit;
    }
  }
}
</style>
