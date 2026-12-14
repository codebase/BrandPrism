<template>
  <fieldset v-if="edit" class="rights-editor">
    <legend>{{ $gettext("Usage Rights") }}</legend>
    <label>{{ $gettext("Rights Owner") }}
      <input name="RightsOwner" :value="asset.RightsOwner" maxlength="255" @input="change" />
    </label>
    <label>{{ $gettext("Credit Line") }}
      <input name="CreditLine" :value="asset.CreditLine" maxlength="512" @input="change" />
    </label>
    <label>{{ $gettext("License and Terms") }}
      <textarea name="License" :value="asset.License" maxlength="4096" rows="2" @input="change"></textarea>
    </label>
    <div class="dates">
      <label>{{ $gettext("Valid From (UTC)") }}
        <input name="StartsAt" type="date" :value="asset.StartsAt" :max="asset.ExpiresAt || '9999-12-31'" @input="change" />
      </label>
      <label>{{ $gettext("Valid Through (UTC)") }}
        <input name="ExpiresAt" type="date" :value="asset.ExpiresAt" :min="asset.StartsAt || '0001-01-01'" max="9999-12-31" @input="change" />
      </label>
    </div>
    <label>{{ $gettext("Delivery") }}
      <select name="Delivery" :value="asset.Delivery" aria-describedby="rights-delivery" @change="change">
        <option value="">{{ $gettext("Standard permissions") }}</option>
        <option value="no_links">{{ $gettext("No external links") }}</option>
        <option value="team_only">{{ $gettext("Team only") }}</option>
      </select>
    </label>
    <p id="rights-delivery">{{ delivery }}</p>
    <p v-if="issue" class="rights-error" role="alert">{{ issue }}</p>
  </fieldset>
  <section v-else class="option-rights" :aria-label="$gettext('Usage Rights')">
    <slot></slot>
    <p><strong>{{ $gettext("Usage Rights") }}</strong> · <bdi>{{ asset.License?.trim() || $gettext("No terms recorded") }}</bdi></p>
    <p v-if="asset.RightsOwner">{{ $gettext("Rights Owner") }} · <bdi>{{ asset.RightsOwner }}</bdi></p>
    <p v-if="asset.CreditLine">{{ $gettext("Credit Line") }} · <bdi>{{ asset.CreditLine }}</bdi></p>
    <p v-if="asset.StartsAt || asset.ExpiresAt">{{ dates }}</p>
    <p v-if="asset.Delivery">{{ delivery }}</p>
  </section>
</template>

<script>
import { $gettext } from "common/gettext";

export const rightsFields = ["RightsOwner", "CreditLine", "License", "StartsAt", "ExpiresAt", "Delivery"];

// Compare canonical UTC dates and the same trimmed UTF-8 byte lengths as the server.
export function rightsIssue(form) {
  for (const date of [form.StartsAt, form.ExpiresAt]) {
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
      return $gettext("Enter a valid date.");
    }
  }
  if (form.StartsAt && form.ExpiresAt && form.StartsAt > form.ExpiresAt) {
    return $gettext("The end date must be on or after the start date.");
  }
  const encoder = new TextEncoder();
  for (const [key, label, limit] of [
    ["RightsOwner", $gettext("Rights Owner"), 255],
    ["CreditLine", $gettext("Credit Line"), 512],
    ["License", $gettext("License and Terms"), 4096],
  ]) {
    if (encoder.encode(form[key].trim()).length > limit) {
      return $gettext("Shorten %{label} to %{limit} bytes or less.", { label, limit });
    }
  }
  return "";
}

export default {
  name: "ManagedRights",
  props: {
    asset: { type: Object, required: true },
    edit: Boolean,
    issue: { type: String, default: "" },
  },
  emits: ["change"],
  computed: {
    delivery() {
      switch (this.asset.Delivery) {
        case "team_only":
          return this.$gettext("Team only. External links and agent access are disabled.");
        case "no_links":
          return this.$gettext("External links are disabled. Authorized agents can still access this file.");
        default:
          return this.$gettext("Your existing permissions control share links and agent access.");
      }
    },
    dates() {
      const { StartsAt: start, ExpiresAt: end } = this.asset;
      if (start && end) {
        return this.$gettext("Valid from %{start} through %{end} (UTC)", { start, end });
      }
      return start ? this.$gettext("Valid from %{start} (UTC)", { start }) : this.$gettext("Valid through %{end} (UTC)", { end });
    },
  },
  methods: {
    change(event) {
      this.$emit("change", event.target.name, event.target.value);
    },
  },
};
</script>

<style scoped>
.rights-editor, .dates, label, .option-rights { display: grid; min-width: 0; gap: 12px; }
.rights-editor { border: 0; margin: 4px 0 0; padding: 0; }
legend { padding: 0 0 12px; font-size: 17px; font-weight: 600; letter-spacing: -.025em; }
.dates { grid-template-columns: repeat(auto-fit, minmax(min(100%, 164px), 1fr)); gap: 10px; }
label { gap: 4px; font-size: 13px; font-weight: 550; }
input, textarea, select {
  min-width: 0;
  width: 100%;
  min-height: 40px;
  padding: 8px 10px;
  font-size: 15px;
  font-weight: 400;
  color: inherit;
  background-color: var(--fill);
  border-radius: 10px;
}
select { appearance: auto; }
option { background: rgb(var(--v-theme-surface)); }
textarea { resize: vertical; }
:is(input, textarea, select):focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
p { margin: 0; color: rgba(var(--v-theme-on-surface), .78); font-size: 13px; }
#rights-delivery { margin-top: -7px; }
.rights-error { color: rgb(var(--v-theme-error)); }
.option-rights { gap: 4px; background: var(--fill); padding: 12px; border-radius: 12px; }
.option-rights strong, .option-rights bdi { color: rgb(var(--v-theme-on-surface)); }
.option-rights bdi { white-space: pre-wrap; }
@media (pointer: coarse) {
  input, textarea, select { font-size: 16px; }
}
</style>
