<template>
  <ModuleContainer ref="moduleContainer" :manifest="manifest">
    <div v-if="cfg" class="lj-wp">
      <!-- Prévia 16:9 (no celular fica fixa no topo ao rolar) -->
      <div class="lj-wp__preview-wrap">
        <div class="lj-wp__preview">
          <WallpaperScreen :config="cfg" />
          <span class="lj-wp__badge">{{ t("preview") }}</span>
        </div>
      </div>

      <!-- Ativo -->
      <div class="lj-wp__card">
        <v-switch
          v-model="cfg.enabled"
          :color="$theme.primary()"
          density="compact"
          hide-details
          inset
          :label="t('enabled')"
        />
        <p class="lj-wp__hint">{{ t("enabled_hint") }}</p>
      </div>

      <!-- Fundo -->
      <div class="lj-wp__card">
        <div class="lj-wp__title">
          <v-icon icon="mdi-image-outline" size="18" />
          {{ t("background") }}
        </div>

        <div class="lj-wp__segment">
          <button
            v-for="opt in types"
            :key="opt.value"
            type="button"
            :class="{ 'is-active': cfg.type == opt.value }"
            @click="cfg.type = opt.value"
          >
            <v-icon :icon="opt.icon" size="18" />
            {{ t(opt.label) }}
          </button>
        </div>

        <!-- Imagem -->
        <template v-if="cfg.type == 'image'">
          <div class="lj-wp__row">
            <v-btn
              :color="$theme.primary()"
              variant="flat"
              rounded="lg"
              prepend-icon="mdi-upload"
              :loading="loading"
              @click="$refs.file.click()"
            >
              {{ cfg.image ? t("change_image") : t("choose_image") }}
            </v-btn>
            <v-btn
              v-if="cfg.image"
              variant="tonal"
              rounded="lg"
              color="error"
              prepend-icon="mdi-delete-outline"
              @click="cfg.image = ''"
            >
              {{ t("remove_image") }}
            </v-btn>
            <input
              ref="file"
              type="file"
              accept="image/*"
              hidden
              @change="onFile"
            />
          </div>

          <v-text-field
            :model-value="isDataUrl ? '' : cfg.image"
            :placeholder="t('image_link')"
            prepend-inner-icon="mdi-link-variant"
            variant="solo-filled"
            flat
            rounded="lg"
            density="compact"
            hide-details
            clearable
            class="mt-3"
            @update:model-value="(v) => (cfg.image = (v || '').trim())"
          />

          <div class="lj-wp__label mt-4">{{ t("fit") }}</div>
          <div class="lj-wp__segment lj-wp__segment--sm">
            <button
              v-for="opt in fits"
              :key="opt.value"
              type="button"
              :class="{ 'is-active': cfg.fit == opt.value }"
              @click="cfg.fit = opt.value"
            >
              {{ t(opt.label) }}
            </button>
          </div>
        </template>

        <!-- Cor -->
        <div class="lj-wp__label" :class="cfg.type == 'image' ? 'mt-4' : ''">
          {{ t("color") }}
        </div>
        <div class="lj-wp__swatches">
          <button
            v-for="c in colors"
            :key="c"
            type="button"
            class="lj-wp__swatch"
            :class="{ 'is-active': sameColor(c) }"
            :style="{ background: c }"
            :title="c"
            @click="cfg.color = c"
          />
          <label class="lj-wp__swatch lj-wp__swatch--custom" :title="cfg.color">
            <v-icon icon="mdi-eyedropper-variant" size="16" />
            <input v-model="cfg.color" type="color" />
          </label>
        </div>

        <div class="lj-wp__label mt-4">
          {{ t("dim") }}
          <span class="lj-wp__value">{{ cfg.dim || 0 }}%</span>
        </div>
        <v-slider
          v-model="cfg.dim"
          :min="0"
          :max="80"
          :step="5"
          :color="$theme.primary()"
          hide-details
          density="compact"
        />
      </div>

      <!-- Sobre o fundo -->
      <div class="lj-wp__card">
        <div class="lj-wp__title">
          <v-icon icon="mdi-format-text" size="18" />
          {{ t("overlay") }}
        </div>
        <v-text-field
          v-model="cfg.message"
          :label="t('message')"
          :placeholder="t('message_placeholder')"
          variant="solo-filled"
          flat
          rounded="lg"
          density="compact"
          hide-details
          clearable
        />
        <v-switch
          v-model="cfg.show_clock"
          :color="$theme.primary()"
          density="compact"
          hide-details
          inset
          :label="t('show_clock')"
          class="mt-2"
        />
      </div>

      <v-btn
        block
        size="large"
        rounded="lg"
        :color="$theme.primary()"
        prepend-icon="mdi-projector-screen-outline"
        class="mt-1"
        @click="project()"
      >
        {{ t("project") }}
      </v-btn>
    </div>
  </ModuleContainer>
</template>

<script setup>
/* ########################################################### */
/* ####### INSTALAÇÃO DO MODULO ############################## */
/* ########################################################### */
defineOptions({ name: "WallpaperIndex" });
import { ref, computed, getCurrentInstance } from "vue";
import manifest from "../manifest.json";
import ModuleContainer from "@/components/ModuleContainer.vue";
const moduleContainer = ref(null);
const t = (key) => {
  return moduleContainer.value?.t(key) || key;
};
const userdata = computed(() => {
  return moduleContainer.value?.userdata;
});
/* ########################################################### */
/* ########################################################### */
/* ########################################################### */

import WallpaperScreen from "../components/WallpaperScreen.vue";

const { proxy } = getCurrentInstance();
const loading = ref(false);

const types = [
  { value: "image", label: "type_image", icon: "mdi-image" },
  { value: "color", label: "type_color", icon: "mdi-palette" },
];
const fits = [
  { value: "cover", label: "fit_cover" },
  { value: "contain", label: "fit_contain" },
];
const colors = [
  "#000000",
  "#0f172a",
  "#1e3a5f",
  "#14532d",
  "#4a1d4f",
  "#7f1d1d",
  "#3f3f46",
  "#ffffff",
];

// Proxy que lê/grava direto em modules.wallpaper.* (salvo no aparelho).
const cfg = computed(() => {
  if (!userdata.value) return null;
  return new Proxy(
    {},
    {
      get: (_, key) => proxy.$userdata.get(`modules.wallpaper.${key}`),
      set: (_, key, value) => {
        try {
          proxy.$userdata.set(`modules.wallpaper.${key}`, value);
        } catch {
          proxy.$alert.error({ text: t("image_error"), translate: false });
        }
        return true;
      },
    },
  );
});

const isDataUrl = computed(() =>
  String(cfg.value?.image || "").startsWith("data:"),
);

function sameColor(c) {
  return String(cfg.value?.color || "").toLowerCase() == c.toLowerCase();
}

// Reduz a imagem (máx. 1920px, JPEG) para caber no armazenamento do aparelho.
function onFile(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  loading.value = true;

  const reader = new FileReader();
  reader.onerror = () => fail();
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => fail();
    img.onload = () => {
      const scale = Math.min(1, 1920 / img.width, 1080 / img.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      cfg.value.image = canvas.toDataURL("image/jpeg", 0.85);
      cfg.value.type = "image";
      loading.value = false;
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function fail() {
  loading.value = false;
  proxy.$alert.error({ text: t("image_error"), translate: false });
}

function project() {
  proxy.$popup.open("wallpaper");
}
</script>

<style scoped>
.lj-wp {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 4px 2px 8px;
}
.lj-wp__preview {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 16px;
  overflow: hidden;
  background: #000;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.25);
}
.lj-wp__badge {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(6px);
}
.lj-wp__card {
  padding: 14px 16px;
  border-radius: 16px;
  background: rgba(var(--v-theme-on-surface), 0.04);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.lj-wp__hint {
  margin: 2px 0 0 0;
  font-size: 0.8rem;
  color: rgba(var(--v-theme-on-surface), 0.6);
}
.lj-wp__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgb(var(--v-theme-primary));
}
.lj-wp__label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 0.8rem;
  font-weight: 600;
  color: rgba(var(--v-theme-on-surface), 0.7);
}
.lj-wp__value {
  font-variant-numeric: tabular-nums;
  color: rgb(var(--v-theme-primary));
}
.lj-wp__row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.lj-wp__segment {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.lj-wp__segment button {
  flex: 1 1 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  border: 0;
  border-radius: 9px;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  color: rgba(var(--v-theme-on-surface), 0.7);
  background: transparent;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}
.lj-wp__segment button.is-active {
  color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
}
.lj-wp__segment--sm button {
  height: 32px;
  font-size: 0.8rem;
}
.lj-wp__swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.lj-wp__swatch {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 2px solid rgb(var(--v-theme-surface));
  box-shadow: 0 0 0 1px rgba(var(--v-theme-on-surface), 0.2);
  cursor: pointer;
  transition: transform 0.12s ease;
}
.lj-wp__swatch:hover {
  transform: scale(1.08);
}
.lj-wp__swatch.is-active {
  box-shadow: 0 0 0 2px rgb(var(--v-theme-primary));
}
.lj-wp__swatch--custom {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.7);
  background: conic-gradient(
    #f44336,
    #ffeb3b,
    #4caf50,
    #03a9f4,
    #9c27b0,
    #f44336
  );
}
.lj-wp__swatch--custom .v-icon {
  color: #fff;
  filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.6));
}
.lj-wp__swatch--custom input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

/* ---------- Celular ---------- */
@media (max-width: 600px) {
  .lj-wp {
    gap: 12px;
    padding-top: 0;
  }
  .lj-wp__preview-wrap {
    /* -20px: encosta no topo da janela, cobrindo o espaçamento interno */
    position: sticky;
    top: -20px;
    z-index: 2;
    margin: -20px -20px 0;
    padding: 24px 20px 10px;
    background: rgba(var(--v-theme-surface), 0.97);
    box-shadow: 0 6px 12px -10px rgba(0, 0, 0, 0.35);
  }
  .lj-wp__preview {
    border-radius: 14px;
  }
  .lj-wp__card {
    padding: 12px 14px;
    border-radius: 14px;
  }
  /* 8 cores + seletor na mesma linha */
  .lj-wp__swatches {
    display: grid;
    grid-template-columns: repeat(9, 1fr);
    gap: 6px;
  }
  .lj-wp__swatch {
    width: 100%;
    height: auto;
    aspect-ratio: 1;
  }
  .lj-wp__row .v-btn {
    flex: 1 1 auto;
  }
}
</style>
