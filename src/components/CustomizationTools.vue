<template>
  <div class="lj-cust">
    <!-- Cabeçalho -->
    <header class="lj-cust__head">
      <span class="lj-cust__head-icon"><v-icon icon="mdi-palette-outline" size="20" /></span>
      <div class="lj-cust__head-text">
        <div class="lj-cust__head-title">{{ $t("components.customization.title") }}</div>
        <div class="lj-cust__head-sub">{{ $t("components.customization.subtitle") }}</div>
      </div>
      <v-btn
        variant="tonal"
        size="small"
        prepend-icon="mdi-restore"
        class="lj-cust__restore"
        @click="restore"
      >
        {{ $t("components.customization.restore_configs") }}
      </v-btn>
      <v-btn
        v-if="closeCustomization"
        icon="mdi-close"
        variant="text"
        size="small"
        :title="$t('components.customization.close')"
        @click="closeCustomization()"
      />
    </header>

    <!-- Blocos -->
    <div class="lj-cust__blocks">
      <section v-for="(block, b) in blocks" :key="b" class="lj-cust__block">
        <div class="lj-cust__block-title">
          <v-icon :icon="blockIcon(block)" size="16" />
          {{ block.name }}
        </div>

        <div class="lj-cust__groups">
          <div v-for="(group, g) in block.items" :key="g" class="lj-cust__group">
            <div v-for="(item, i) in group" :key="i" class="lj-cust__field" :class="`lj-cust__field--${item?.type}`">
              <label v-if="item?.label" class="lj-cust__label">{{ item.label }}</label>

              <!-- Cor -->
              <label v-if="item?.type == 'color'" class="lj-swatch">
                <span class="lj-swatch__dot" :style="{ background: userdata[item.property] }" />
                <span class="lj-swatch__hex">{{ (userdata[item.property] || "").toUpperCase() }}</span>
                <input v-model="userdata[item.property]" type="color" class="lj-swatch__input" :aria-label="item.label" />
              </label>

              <!-- Tamanho / borda -->
              <div v-else-if="['font-size', 'border-spacing'].includes(item?.type)" class="lj-stepper">
                <button type="button" :aria-label="`${item.label} -`" @click="step(item, -1)">
                  <v-icon icon="mdi-minus" size="16" />
                </button>
                <input
                  :value="userdata[item.property]"
                  type="number"
                  min="1"
                  max="90"
                  inputmode="numeric"
                  :aria-label="item.label"
                  @change="setNumber(item, $event.target.value)"
                />
                <button type="button" :aria-label="`${item.label} +`" @click="step(item, 1)">
                  <v-icon icon="mdi-plus" size="16" />
                </button>
              </div>

              <!-- Fonte (cada nome na própria fonte) -->
              <v-select
                v-else-if="item?.type == 'font'"
                v-model="userdata[item.property]"
                :items="fonts"
                item-title="label"
                item-value="value"
                variant="solo-filled"
                flat
                density="compact"
                rounded="lg"
                hide-details
                class="lj-cust__select"
              >
                <template v-slot:selection="{ item: f }">
                  <span :style="{ fontFamily: fontOf(f).value }">{{ fontOf(f).label }}</span>
                </template>
                <template v-slot:item="{ props: p, item: f }">
                  <v-list-item v-bind="p" :title="undefined">
                    <span :style="{ fontFamily: fontOf(f).value, fontSize: '1rem' }">{{ fontOf(f).label }}</span>
                  </v-list-item>
                </template>
              </v-select>

              <!-- Alinhamento -->
              <div v-else-if="['h-align', 'v-align'].includes(item?.type)" class="lj-segment" role="group" :aria-label="item.label">
                <button
                  v-for="opt in alignOptions(item.type)"
                  :key="opt.value"
                  type="button"
                  :class="{ 'is-on': userdata[item.property] == opt.value }"
                  :title="opt.label"
                  :aria-pressed="userdata[item.property] == opt.value"
                  @click="userdata[item.property] = opt.value"
                >
                  <v-icon :icon="opt.icon" size="18" />
                </button>
              </div>

              <!-- Imagem -->
              <v-text-field
                v-else-if="item?.type == 'image'"
                v-model="userdata[item.property]"
                :placeholder="$t('components.customization.image_placeholder')"
                prepend-inner-icon="mdi-image-outline"
                variant="solo-filled"
                flat
                density="compact"
                rounded="lg"
                clearable
                hide-details
                class="lj-cust__select"
              />

              <!-- Ajuste da imagem -->
              <v-select
                v-else-if="item?.type == 'object-fit'"
                v-model="userdata[item.property]"
                :items="fit"
                item-title="label"
                item-value="value"
                variant="solo-filled"
                flat
                density="compact"
                rounded="lg"
                hide-details
                class="lj-cust__select"
              />

              <!-- Transparência -->
              <div v-else-if="item?.type == 'opacity'" class="lj-range">
                <v-slider
                  v-model="userdata[item.property]"
                  :min="0"
                  :max="100"
                  :step="1"
                  color="primary"
                  hide-details
                  :thumb-size="16"
                  :track-size="4"
                />
                <span class="lj-range__value">{{ Math.round(userdata[item.property] ?? 0) }}%</span>
              </div>

              <div v-else class="text-error">Type "{{ item?.type }}" invalid!</div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script>
export default {
  name: "CustomizationToolsComponent",
  inject: {
    closeCustomization: { default: null },
  },
  props: {
    module: Object,
    items: Array,
  },
  data: () => ({
    fonts: [
      { label: "Arial", value: "Arial, sans-serif" },
      { label: "Helvetica", value: "Helvetica, sans-serif" },
      { label: "Times New Roman", value: "Times New Roman, serif" },
      { label: "Georgia", value: "Georgia, serif" },
      { label: "Courier New", value: "Courier New, monospace" },
      { label: "Verdana", value: "Verdana, sans-serif" },
      { label: "DIN Condensed", value: "DINCondensedBold, sans-serif" },
      { label: "Roboto", value: "Roboto, sans-serif" },
    ],
  }),
  computed: {
    blocks() {
      return (this.items || []).map((block) => this.toBlock(block));
    },
    userdata() {
      return new Proxy(
        {},
        {
          get: (_, key) => {
            return this.$userdata.get(`modules.${this.module.id}.${key}`, null);
          },
          set: (_, key, value) => {
            this.$userdata.set(`modules.${this.module.id}.${key}`, value);
            return true;
          },
        },
      );
    },
    fit() {
      return [
        { label: this.$t("components.customization.fit.none"), value: "none" },
        { label: this.$t("components.customization.fit.fill"), value: "fill" },
        { label: this.$t("components.customization.fit.contain"), value: "contain" },
        { label: this.$t("components.customization.fit.cover"), value: "cover" },
      ];
    },
  },
  methods: {
    // Item do slot do v-select (Vuetify 3/4) ou o próprio valor salvo.
    fontOf(f) {
      const raw = f?.raw ?? f;
      const value = typeof raw == "string" ? raw : (raw?.value ?? f?.value);
      const found = this.fonts.find((x) => x.value == value);
      return found || { label: raw?.label ?? f?.title ?? value, value };
    },
    t(text) {
      return this.$t(`modules.${this.module.id}.${text}`);
    },
    toBlock(item) {
      /* Blocos */
      if (typeof item == "string") {
        item = { name: this.label(item), items: this.toArray(item) };
      } else if (Array.isArray(item)) {
        item = { name: "", items: item };
      } else {
        item = { ...item };
      }

      item.items = this.toArray(item?.items).map((group) => {
        /* Grupos */
        return this.toArray(group).map((el) => {
          /* Elementos */
          return {
            ...this.properties(el),
            property: el,
            label: this.label(el),
          };
        });
      });
      return item;
    },
    toArray(item) {
      if (item == null) return [];
      if (typeof item == "string") return [item];
      if (!Array.isArray(item)) return [];
      return item;
    },
    label(item) {
      const key = this.module?.manifest?.customization[item]?.label;
      return key ? this.t(key) : "";
    },
    properties(item) {
      return this.module?.manifest?.customization[item];
    },
    // Ícone do bloco a partir do tipo do primeiro controle dele.
    blockIcon(block) {
      const types = block.items.flat().map((i) => i?.type);
      if (types.includes("image") || types.includes("opacity")) return "mdi-image-filter-hdr";
      if (types.includes("h-align") || types.includes("v-align")) return "mdi-format-align-center";
      if (types.includes("font")) return "mdi-format-text";
      if (types.includes("border-spacing")) return "mdi-border-outside";
      if (types.includes("color")) return "mdi-palette-outline";
      return "mdi-tune-variant";
    },
    alignOptions(type) {
      const c = "components.customization.align";
      return type == "h-align"
        ? [
            { value: "start", icon: "mdi-format-horizontal-align-left", label: this.$t(`${c}.left`) },
            { value: "center", icon: "mdi-format-horizontal-align-center", label: this.$t(`${c}.center`) },
            { value: "end", icon: "mdi-format-horizontal-align-right", label: this.$t(`${c}.right`) },
          ]
        : [
            { value: "start", icon: "mdi-format-vertical-align-top", label: this.$t(`${c}.top`) },
            { value: "center", icon: "mdi-format-vertical-align-center", label: this.$t(`${c}.middle`) },
            { value: "end", icon: "mdi-format-vertical-align-bottom", label: this.$t(`${c}.bottom`) },
          ];
    },
    setNumber(item, value) {
      const n = Math.min(90, Math.max(1, parseInt(value, 10) || 1));
      this.userdata[item.property] = n;
    },
    step(item, delta) {
      this.setNumber(item, (Number(this.userdata[item.property]) || 0) + delta);
    },
    restore() {
      this.$alert.yesno("components.customization.restore_dialog", (btn) => {
        if (btn != "yes") return;
        this.blocks.forEach((block) =>
          block.items.forEach((group) =>
            group.forEach((item) => {
              if (item.property) this.userdata[item.property] = item.default;
            }),
          ),
        );
      });
    },
  },
};
</script>

<style scoped>
.lj-cust {
  display: flex;
  flex-direction: column;
  max-height: min(72vh, 560px);
}

/* Cabeçalho */
.lj-cust__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px 12px 20px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.lj-cust__head-icon {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}
.lj-cust__head-text {
  flex: 1;
  min-width: 0;
}
.lj-cust__head-title {
  font-size: 1rem;
  font-weight: 700;
}
.lj-cust__head-sub {
  font-size: 0.78rem;
  opacity: 0.65;
}
.lj-cust__restore {
  text-transform: none;
  letter-spacing: 0;
}

/* Blocos em cartões; rolam na horizontal no desktop */
.lj-cust__blocks {
  display: flex;
  gap: 12px;
  padding: 14px 16px 18px;
  overflow-x: auto;
  overflow-y: auto;
}
.lj-cust__block {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px 14px;
  border-radius: 14px;
  background: rgba(var(--v-theme-on-surface), 0.03);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.lj-cust__block-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgb(var(--v-theme-primary));
}
.lj-cust__groups {
  display: flex;
  gap: 14px;
  flex: 1;
}
.lj-cust__group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.lj-cust__group + .lj-cust__group {
  padding-left: 14px;
  border-left: 1px dashed rgba(var(--v-theme-on-surface), 0.12);
}
.lj-cust__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.lj-cust__label {
  font-size: 0.72rem;
  font-weight: 600;
  opacity: 0.7;
}
.lj-cust__select {
  width: 200px;
}

/* Cor */
.lj-swatch {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px 0 6px;
  border-radius: 10px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.lj-swatch:hover {
  background: rgba(var(--v-theme-on-surface), 0.1);
}
.lj-swatch__dot {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid rgb(var(--v-theme-surface));
  box-shadow: 0 0 0 1px rgba(var(--v-theme-on-surface), 0.25);
}
.lj-swatch__hex {
  font-size: 0.8rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}
.lj-swatch__input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

/* Tamanho / borda */
.lj-stepper {
  display: inline-flex;
  align-items: center;
  height: 40px;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.lj-stepper button {
  width: 36px;
  height: 100%;
  border: none;
  background: none;
  color: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.lj-stepper button:hover {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}
.lj-stepper input {
  width: 46px;
  height: 100%;
  border: none;
  outline: none;
  background: rgb(var(--v-theme-surface));
  color: inherit;
  font: inherit;
  font-weight: 700;
  text-align: center;
  -moz-appearance: textfield;
}
.lj-stepper input::-webkit-outer-spin-button,
.lj-stepper input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

/* Alinhamento (segmentado) */
.lj-segment {
  display: inline-flex;
  padding: 3px;
  gap: 2px;
  border-radius: 10px;
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.lj-segment button {
  width: 38px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  background: none;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.lj-segment button:hover {
  opacity: 1;
}
.lj-segment button.is-on {
  opacity: 1;
  color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.15);
}

/* Transparência */
.lj-range {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 200px;
}
.lj-range__value {
  min-width: 38px;
  text-align: right;
  font-size: 0.8rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.lj-swatch:focus-within,
.lj-stepper button:focus-visible,
.lj-segment button:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* Celular: blocos empilhados */
@media (max-width: 760px) {
  .lj-cust__blocks {
    flex-direction: column;
    overflow-x: hidden;
  }
  .lj-cust__groups {
    flex-wrap: wrap;
  }
  .lj-cust__group + .lj-cust__group {
    padding-left: 0;
    border-left: none;
  }
  .lj-cust__restore :deep(.v-btn__content) {
    font-size: 0;
  }
  .lj-cust__head-sub {
    display: none;
  }
}
</style>
