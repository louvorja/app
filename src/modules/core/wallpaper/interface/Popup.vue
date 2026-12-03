<template>
  <WallpaperScreen :config="config" />
</template>

<script>
import WallpaperScreen from "../components/WallpaperScreen.vue";

export default {
  name: "PopupWallpaperPage",
  components: { WallpaperScreen },
  computed: {
    config() {
      return this.$userdata.get("modules.wallpaper") || {};
    },
  },
};
</script>
