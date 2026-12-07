<template>
  <!-- Sem arredondado aqui no container -- com overflow-hidden pra bater o
       canto, as setas de rolagem do v-tabs/v-slide-group (show-arrows)
       ficavam cortadas de forma estranha bem na ponta. Arredondado só nos
       elementos internos (abas e tiles dos módulos, ver rounded="lg" abaixo). -->
  <v-card flat :rounded="0">
    <v-sheet color="red">
      <!-- Visual do app web (app-main): aba selecionada como uma "pasta"
           na cor do fundo, emendada na faixa dos módulos logo abaixo. -->
      <v-tabs
        v-model="tab"
        :bg-color="$theme.primary()"
        :border="0"
        hide-slider
        height="38"
        density="compact"
        class="lj-ribbon-tabs"
      >
        <v-tab
          v-for="(group, group_key) in module_group"
          :key="group_key"
          :value="group_key"
          v-show="countModules(group.modules) != 0"
          show-arrows
          class="px-5 lj-ribbon-tab"
          selected-class="lj-ribbon-tab--active"
        >
          {{ $t(group.title) }}
        </v-tab>
      </v-tabs>
    </v-sheet>
    <v-tabs-window v-model="tab">
      <v-tabs-window-item
        v-for="(group, group_key) in module_group"
        :key="group_key"
        :value="group_key"
        v-show="countModules(group.modules) != 0"
      >
        <v-slide-group show-arrows>
          <v-slide-group-item
            v-for="(module, module_key) in sortModules(group.modules)"
            :key="module_key"
          >
            <v-card
              flat
              rounded="lg"
              class="lj-ribbon-app"
              v-if="
                (module.language
                  ? module.language == language
                  : !module.development || (is_dev && module.development))
                && !(module.manifest?.onlineOnlyLanguages?.includes(language) && !is_online)
              "
              :color="
                module.invalid ? 'error' : module.development ? 'warning' : ''
              "
              @click="$modules.open(module_key)"
            >
              <v-card-text
                class="d-flex flex-column align-center justify-center h-100 pa-0 pt-1 px-2"
              >
                <v-icon :icon="module.icon" :size="40" style="flex: 1" />
                <v-card-title
                  class="text-center font-weight-light text-title-small"
                  style="text-wrap: initial"
                >
                  <small>{{ moduleTitle(module) }}</small>
                </v-card-title>
              </v-card-text>
            </v-card>
          </v-slide-group-item>
        </v-slide-group>
      </v-tabs-window-item>
    </v-tabs-window>
    <v-divider />
  </v-card>
</template>

<script>
export default {
  name: "AppsRibbonLayout",
  data: () => ({
    tab: null,
  }),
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
    moduleTitle(module) {
      if (!module.title) return module.manifest?.name || '';
      const translated = this.$t(module.title);
      if (translated !== module.title) return translated;
      if (module.manifest?.name) return module.manifest.name;
      const locale = this.$i18n?.locale?.value || this.$i18n?.locale || 'pt';
      const translations = module.manifest?.translations?.[locale] || module.manifest?.translations?.['pt'];
      return translations?.title || translated;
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
};
</script>

<style scoped>
/* Aba selecionada: "pasta" na cor do fundo emendada na área dos módulos
   (mesmo visual do app web — app-main/src/layout/AppsRibbon.vue). */
.lj-ribbon-tabs :deep(.lj-ribbon-tab) {
  border-radius: 10px 10px 0 0;
  margin-top: 4px;
  height: calc(100% - 4px) !important;
  min-width: 0;
  font-size: 0.85rem;
  letter-spacing: 0.01em;
  transition: background-color 0.2s ease, color 0.2s ease;
}
/* Abas não selecionadas: texto branco sobre a cor do tema */
.lj-ribbon-tabs :deep(.lj-ribbon-tab) {
  color: #fff !important;
}
/* Selecionada: mesma cor de fundo e de texto da faixa dos módulos abaixo
   (texto branco no tema escuro, igual a "Coletâneas", "Músicas" etc.) */
.lj-ribbon-tabs :deep(.lj-ribbon-tab.lj-ribbon-tab--active) {
  background-color: rgb(var(--v-theme-surface)) !important;
  color: rgb(var(--v-theme-on-surface)) !important;
  font-weight: 600;
}
.lj-ribbon-tabs :deep(.lj-ribbon-tab--active .v-btn__overlay) {
  opacity: 0 !important;
}
/* Hover dos módulos: tom suave da cor do tema em vez do cinza padrão */
.lj-ribbon-app {
  transition: background-color 0.2s ease, color 0.2s ease;
}
.lj-ribbon-app:not(.bg-warning):not(.bg-error):hover {
  background-color: rgba(var(--v-theme-primary), 0.1) !important;
}
.lj-ribbon-app:not(.bg-warning):not(.bg-error) :deep(.v-card__overlay) {
  display: none;
}
</style>
