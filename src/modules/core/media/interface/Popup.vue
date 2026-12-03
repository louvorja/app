<template>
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
  <!-- Música fechada: volta para o fundo de tela fixo. -->
  <WallpaperScreen v-else-if="wallpaper.enabled" :config="wallpaper" />
</template>

<script>
import manifest from "../manifest.json";

import LSlide from "@/components/Slide.vue";
import WallpaperScreen from "@/modules/core/wallpaper/components/WallpaperScreen.vue";

export default {
  name: "PopupMediaPage",
  components: {
    LSlide,
    WallpaperScreen,
  },
  computed: {
    /* COMPUTEDS OBRIGATÓRIAS - INÍCIO */
    /* NÃO MODIFICAR */
    module_id() {
      return manifest.id;
    },
    module() {
      return this.$modules.get(this.module_id);
    },
    /* COMPUTEDS OBRIGATÓRIAS - FIM */
    config() {
      return this.$media.config();
    },
    slide_index() {
      return this.config.slide_index;
    },
    slide() {
      return this.$media.slide();
    },
    musicianMode() {
      return !!this.$appdata.get("musician_mode");
    },
    wallpaper() {
      return this.$userdata.get("modules.wallpaper") || {};
    },
  },
};
</script>
