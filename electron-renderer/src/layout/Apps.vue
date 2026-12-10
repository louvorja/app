<template>
  <div class="apps">
    <!-- Layout de tiles (botão do cabeçalho): logo como marca d'água,
         centralizado, por trás dos tiles e sem capturar cliques -->
    <img src="@/assets/imgs/logo.svg" class="lj-watermark" alt="" aria-hidden="true" />
    <v-expansion-panels
      v-model="panels_active"
      flat
      multiple
      :rounded="false"
      class="ma-0 pa-0"
    >
      <v-expansion-panel
        v-for="(group, group_key) in module_group"
        :key="group_key"
        class="ma-0 pa-0"
      >
        <v-expansion-panel-title
          v-if="countModules(group.modules) != 0"
          class="my-0 py-0"
        >
          <v-icon v-if="group.icon" size="18" class="mr-2">{{ group.icon }}</v-icon>
          {{ $t(group.title) }}
        </v-expansion-panel-title>
        <v-expansion-panel-text
          v-if="countModules(group.modules) != 0"
          class="ma-0 pa-0"
        >
          <v-container fluid class="ma-0 pa-0">
            <AppsGroupTiles
              :modules="group.modules"
              :group-key="group_key"
              :color="groupColor(group_key)"
            />
          </v-container>
        </v-expansion-panel-text>
      </v-expansion-panel>
    </v-expansion-panels>
  </div>
</template>

<script>
import AppsGroupTiles from "./AppsGroupTiles.vue";

export default {
  name: "AppsLayout",
  components: { AppsGroupTiles },
  data: () => ({
    panels_active: [],
  }),
  watch: {
    module_group() {
      this.panels_active = Object.keys(this.module_group).map((_, key) => key);
    },
  },
  computed: {
    module_group() {
      return Object.entries(this.$modules.getGroups())
        .filter(([, value]) => Object.keys(value.modules).length > 0)
        .reduce((result, [key, value]) => {
          result[key] = value;
          return result;
        }, {});
    },
    is_dev: {
      get() {
        return this.$appdata.get("is_dev");
      },
      set(value) {
        if (!value) {
          this.$appdata.set("is_dev", value);
        }
      },
    },
    language: {
      get() {
        return this.$userdata.get("language");
      },
      set(value) {
        if (!value) {
          this.$userdata.set("language", value);
        }
      },
    },
    // Ver comentário equivalente em layout/Menu.vue.
    is_online() {
      return !this.$appdata.get("offline_mode");
    },
  },
  methods: {
    groupColor(group_key) {
      // Cores da identidade visual oficial (Manual Prático de Marca), uma
      // por categoria — mesmas do app web (app-main).
      return (
        {
          musics: "#2f557f", // Denim
          bible: "#3e8391", // Ming
          planning: "#4b207f", // Emperor
          utilities: "#4d7549", // Cool
        }[group_key] || this.$theme.primary()
      );
    },
    moduleTitle(module) {
      if (!module.title) return module.manifest?.name || '';
      const translated = this.$t(module.title);
      return translated !== module.title ? translated : (module.manifest?.name || translated);
    },
    sortModules(modules) {
      //Ordena pelo idioma selecionado
      return this.$modules.sort(modules, this.$t);
    },
    countModules(modules) {
      return Object.keys(modules).filter((key) =>
        !this.is_dev
          ? !modules[key].development || modules[key].development === false
          : true,
      ).length;
    },
  },
  mounted() {
    this.panels_active = Object.keys(this.module_group).map((_, key) => key);
  },
};
</script>

<style scoped>
.apps {
  overflow: auto !important;
  width: 100%;
}

.lj-watermark {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  height: min(55vh, 420px);
  width: auto;
  opacity: 0.08;
  pointer-events: none;
  user-select: none;
  z-index: 0;
}

/* Painéis transparentes para a marca d'água aparecer por trás dos tiles */
.apps :deep(.v-expansion-panels) {
  position: relative;
  z-index: 1;
}
.apps :deep(.v-expansion-panel),
.apps :deep(.v-expansion-panel__shadow),
.apps :deep(.v-expansion-panel-title),
.apps :deep(.v-expansion-panel-text) {
  background: transparent !important;
}
</style>
