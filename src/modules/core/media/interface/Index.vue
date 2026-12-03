<template>
  <Window
    v-model="module.show"
    :title="config?.title"
    :subtitle="
      config?.subtitle +
      (config?.track > 0 ? ' | ' + t('general.track') + ' ' + config.track : '')
    "
    :image="config?.image ? $path.file(config.image) : ''"
    title-class="text-h5 font-weight-bold"
    closable
    minimizable
    compact
    compact_footer
    @close="$media.close()"
    @minimize="$media.minimize()"
    @resize="resize"
    size="large"
    :scrollPos="scrollPos"
    dark
  >
    <template v-slot:system_buttons>
      <v-menu v-if="is_online">
        <template v-slot:activator="{ props }">
          <v-btn
            v-bind="props"
            class="ms-2"
            icon="mdi-menu"
            variant="text"
            size="small"
          />
        </template>
        <v-card>
          <v-card-text>
            <v-tooltip :text="t('inputs.lazy_load_tooltip')">
              <template v-slot:activator="{ props }">
                <v-switch
                  color="blue"
                  v-bind="props"
                  v-model="lazy_load"
                  :label="t('inputs.lazy_load')"
                />
              </template>
            </v-tooltip>
            <v-tooltip :text="t('inputs.fade_audio_tooltip')">
              <template v-slot:activator="{ props }">
                <v-switch
                  color="blue"
                  v-bind="props"
                  v-model="fade_audio"
                  :label="t('inputs.fade_audio')"
                />
              </template>
            </v-tooltip>
            <v-tooltip :text="t('inputs.musician_mode_tooltip')">
              <template v-slot:activator="{ props }">
                <v-switch
                  color="blue"
                  v-bind="props"
                  v-model="musicianMode"
                  :label="t('inputs.musician_mode')"
                />
              </template>
            </v-tooltip>
          </v-card-text>
        </v-card>
      </v-menu>
    </template>

    <div
      class="d-flex flex-no-wrap align-stretch flex-row justify-space-between lj-media"
    >
      <div class="w-100">
        <!-- iPhone (inclusive iOS 26) não tem a Fullscreen API para elementos:
             a lib cai numa "tela cheia simulada" (position: fixed). Para ela
             funcionar, o bloco é teleportado para o <body> (fora do diálogo,
             cujo backdrop-filter prende elementos fixed) e perde o
             position-sticky, que tem !important e anulava o fixed. -->
        <fullscreen
          v-model="fullscreen"
          :fullscreen="!native_fullscreen && fullscreen"
          :exit-on-click-wrapper="false"
          :teleport="!native_fullscreen"
          class="w-100"
          :class="{ 'position-sticky': !fullscreen }"
          :style="{
            top: 0,
            height: `${preview_height}px`,
            overflow: 'hidden',
            zIndex: fullscreen ? 3000 : 'auto',
            backgroundColor: fullscreen ? '#000' : undefined,
          }"
        >
          <l-slide
            v-if="slide"
            :slide_number="config.slide_index"
            :cover="slide.cover == true"
            :text="slide.lyric"
            :aux_text="slide.aux_lyric"
            :image="slide.url_image ? $path.file(slide.url_image) : null"
            :image_position="slide.image_position"
            :musicianMode="musicianMode"
          />
          <l-fullscreen-player v-if="fullscreen" />
        </fullscreen>
      </div>
      <aside v-if="$vuetify.display.width > 600" class="lj-slides">
        <div class="lj-slides__head">
          <span>{{ t("general.slides") }}</span>
          <span class="lj-slides__count">
            {{ (config?.slide_index ?? 0) + 1 }}/{{ slides.length }}
          </span>
        </div>
        <button
          v-for="(item, index) in slides"
          :key="index"
          ref="slideItem"
          type="button"
          class="lj-slides__item"
          :class="{
            'lj-slides__item--active': config.slide_index === index,
            'lj-slides__item--past': config.slide_index > index,
          }"
          @click="$media.goToSlide(index)"
        >
          <span class="lj-slides__num">{{ index + 1 }}</span>
          <span class="lj-slides__body">
            <span v-if="item.cover" class="lj-slides__text lj-slides__text--cover">
              {{ item.lyric }}
            </span>
            <span v-else class="lj-slides__text" v-html="item.lyric" />
            <span
              v-if="config.audio != '' && config.slide_index == index"
              class="lj-slides__progress"
              :class="{ 'lj-slides__progress--paused': config.is_paused }"
            >
              <span
                :style="{ width: `${loading ? 0 : config.slide_progress || 0}%` }"
              />
            </span>
          </span>

          <img
            v-if="item.url_image"
            :src="$path.file(item.url_image)"
            style="display: none"
            alt=""
          />
        </button>
      </aside>
    </div>

    <template v-slot:footer>
      <l-player location="window" />
    </template>
  </Window>
</template>

<script>
import manifest from "../manifest.json";

import Window from "@/components/Window.vue";

import LSlide from "@/components/Slide.vue";
import LPlayer from "@/components/Player.vue";
import LFullscreenPlayer from "@/components/FullscreenPlayer.vue";

export default {
  name: "MediaComponent",
  components: {
    Window,
    LSlide,
    LPlayer,
    LFullscreenPlayer,
  },
  data: () => ({
    preview_height: 0,
    scrollPos: 0,
  }),
  computed: {
    /* COMPUTEDS OBRIGATÓRIAS - INÍCIO */
    /* NÃO MODIFICAR */
    module_id() {
      return manifest.id;
    },
    module() {
      return this.$modules.get(this.module_id);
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
    /* COMPUTEDS OBRIGATÓRIAS - FIM */
    is_online() {
      return this.$appdata.get("is_online");
    },
    loading() {
      return this.module.loading;
    },
    config() {
      return this.$media.config();
    },
    slide_index() {
      return this.config?.slide_index;
    },
    slides() {
      return this.$media.slides();
    },
    slide() {
      return this.$media.slide();
    },
    native_fullscreen() {
      return !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
    },
    fullscreen: {
      get() {
        return this.module.config.fullscreen;
      },
      set(value) {
        this.$media.fullscreen(value);
      },
    },
    lazy_load: {
      get() {
        return this.$userdata.get("modules.media.lazy_load");
      },
      set(value) {
        this.$userdata.set("modules.media.lazy_load", value);
      },
    },
    fade_audio: {
      get() {
        return this.$userdata.get("modules.media.fade_audio");
      },
      set(value) {
        this.$userdata.set("modules.media.fade_audio", value);
      },
    },
    musicianMode: {
      get() {
        return !!this.$appdata.get("musician_mode");
      },
      set(value) {
        this.$userdata.set("musician_mode", value);
        this.$appdata.set("musician_mode", value);
      },
    },
  },
  watch: {
    slide_index() {
      if (!this.module.show) {
        return;
      }

      // Mantém o slide atual visível (com o anterior logo acima).
      const items = this.$refs?.slideItem;
      const el = items?.[this.slide_index];
      if (el) {
        const prev = items[this.slide_index - 1];
        setTimeout(() => {
          this.scrollPos = Math.max(0, (prev || el).offsetTop - 44);
        }, 100);
      }
    },
  },
  methods: {
    /* METHODS OBRIGATÓRIOS - INÍCIO */
    /* NÃO MODIFICAR */
    t(text) {
      return this.$t(`modules.${this.module_id}.${text}`);
    },
    /* METHODS OBRIGATÓRIOS - FIM */
    resize(data) {
      this.preview_height = data.container_height;
    },
  },
};
</script>

<style scoped>
.lj-media {
  position: relative;
}

/* ---------- Lista de slides ---------- */
.lj-slides {
  flex: 0 0 280px;
  width: 280px;
  min-height: 100%;
  padding: 0 8px 12px;
  background: #101012;
  border-left: 1px solid rgba(255, 255, 255, 0.06);
  color: #fff;
}
.lj-slides__head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 8px;
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.55);
  background: #101012;
}
.lj-slides__count {
  padding: 2px 8px;
  border-radius: 999px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.08);
}
.lj-slides__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  margin-bottom: 2px;
  padding: 8px 10px 8px 8px;
  border: 0;
  border-radius: 12px;
  text-align: left;
  color: rgba(255, 255, 255, 0.82);
  background: transparent;
  cursor: pointer;
  font: inherit;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}
.lj-slides__item:hover {
  background: rgba(255, 255, 255, 0.06);
}
.lj-slides__item:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: -2px;
}
.lj-slides__item--past {
  color: rgba(255, 255, 255, 0.5);
}
.lj-slides__item--active {
  color: #fff;
  background: rgba(255, 255, 255, 0.12);
}
.lj-slides__item--active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 3px;
  background: #fff;
}
.lj-slides__num {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  font-size: 0.78rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  background: rgba(255, 255, 255, 0.08);
}
.lj-slides__item--active .lj-slides__num {
  color: #111;
  background: #fff;
}
.lj-slides__body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.lj-slides__text {
  font-size: 0.8rem;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.lj-slides__text--cover {
  font-size: 0.9rem;
  font-weight: 700;
}
.lj-slides__progress {
  display: block;
  height: 3px;
  border-radius: 3px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.15);
}
.lj-slides__progress > span {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: #fff;
  transition: width 0.25s linear;
}
.lj-slides__progress--paused > span {
  background: #ffb74d;
}
</style>