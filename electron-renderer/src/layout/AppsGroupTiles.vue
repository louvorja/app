<template>
  <div class="d-flex flex-wrap lj-tile-wrap">
    <template v-for="(module, module_key) in sortModules(modules)" :key="module_key">
      <v-card
        v-if="
          (module.language
            ? module.language == language
            : !module.development || (is_dev && module.development))
          && !(module.manifest?.onlineOnlyLanguages?.includes(language) && !is_online)
        "
        :color="module.invalid ? 'error' : module.development ? 'warning' : color"
        @click="$modules.open(module_key)"
        class="ma-1 lj-app-tile"
        :width="140"
        rounded="xl"
      >
        <v-card-text class="d-flex flex-column align-center justify-center h-100 px-0">
          <v-icon :icon="module.icon" color="#FFFFFF" :size="40" style="flex: 1" />
          <v-card-title class="text-center font-weight-light text-title-small" style="text-wrap: initial">
            <small>{{ moduleTitle(module) }}</small>
          </v-card-title>
        </v-card-text>
      </v-card>
    </template>
  </div>
</template>

<script>
// Tiles grandes e arredondados com degradê, uma cor por categoria
// (mesmo visual do app web — app-main/src/layout/AppsGroupTiles.vue).
export default {
  name: "AppsGroupTiles",
  props: {
    modules: { type: Object, required: true },
    groupKey: { type: String, required: true },
    color: { type: String, required: true },
  },
  computed: {
    is_dev() {
      return this.$appdata.get("is_dev");
    },
    language() {
      return this.$userdata.get("language");
    },
    // Ver comentário equivalente em layout/Menu.vue.
    is_online() {
      return !this.$appdata.get("offline_mode");
    },
  },
  methods: {
    moduleTitle(module) {
      if (!module.title) return module.manifest?.name || "";
      const translated = this.$t(module.title);
      return translated !== module.title ? translated : (module.manifest?.name || translated);
    },
    sortModules(modules) {
      return this.$modules.sort(modules, this.$t);
    },
  },
};
</script>

<style scoped>
.lj-tile-wrap {
  gap: 5px;
}

:deep(.lj-app-tile) {
  background-image: linear-gradient(
    150deg,
    rgba(255, 255, 255, 0.22) 0%,
    rgba(255, 255, 255, 0) 55%
  );
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.18);
  transition: transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.18s ease;
}

:deep(.lj-app-tile:hover) {
  transform: translateY(-4px) scale(1.03);
  box-shadow: 0 12px 24px rgba(0, 0, 0, 0.26);
}
</style>
