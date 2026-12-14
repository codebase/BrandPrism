<template>
  <div class="brand-field">
    <select
      v-if="items.length && !custom"
      :value="modelValue"
      :name="name"
      :aria-label="label"
      @change="select"
    >
      <option value="">{{ placeholder || label }}</option>
      <option v-for="item in items" :key="item.UID" :value="item.UID">{{ item.Name }}</option>
      <option v-if="modelValue && !known" :value="modelValue">{{ modelValue }}</option>
      <option data-manual>{{ $gettext("Enter text…") }}</option>
    </select>
    <template v-else>
      <input
        ref="text"
        :value="modelValue"
        :type="search ? 'search' : 'text'"
        :placeholder="placeholder"
        :name="name"
        :aria-label="label"
        maxlength="42"
        @input="$emit('update:modelValue', $event.target.value)"
      />
      <button
        v-if="items.length"
        type="button"
        :aria-label="$gettext('Show saved options')"
        @click="custom = false"
      ><i class="mdi mdi-chevron-down" aria-hidden="true"></i></button>
    </template>
  </div>
</template>

<script>
export default {
  name: "BrandField",
  props: {
    modelValue: { type: String, default: "" },
    label: { type: String, required: true },
    placeholder: { type: String, default: "" },
    name: { type: String, default: "" },
    items: { type: Array, default: () => [] },
    search: Boolean,
  },
  emits: ["update:modelValue"],
  data() {
    return { custom: false };
  },
  computed: {
    known() {
      return this.items.some((item) => item.UID === this.modelValue);
    },
  },
  methods: {
    select(event) {
      const value = event.target.value;
      if (event.target.selectedOptions[0]?.hasAttribute("data-manual")) {
        this.custom = true;
        if (this.known) {
          this.$emit("update:modelValue", "");
        }
        this.$nextTick(() => this.$refs.text?.focus());
      } else {
        this.$emit("update:modelValue", value);
      }
    },
  },
};
</script>

<style scoped>
.brand-field { display: flex; align-items: center; min-width: 0; position: relative; }
:is(input, select) {
  width: 100%;
  min-height: 40px;
  min-width: 0;
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 400;
  background: var(--fill, var(--soft));
  color: inherit;
}
select { appearance: auto; text-overflow: ellipsis; }
option { background-color: rgb(var(--v-theme-surface)); }
input:not(:last-child) { padding-inline-end: 36px; }
button { position: absolute; inset-inline-end: 1px; width: 36px; height: 38px; font-size: 18px; }
:is(input, select, button):focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
@media (pointer: coarse) { input, select { font-size: 16px; } }
</style>
