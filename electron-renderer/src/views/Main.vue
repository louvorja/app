<template>
  <AppSystemBar />
  <AppHeader />
  <AppMenu />
  <ProjectionPanel />

  <AppModules />
  <AppAlert />
  <MediaChoiceDialog />

  <AppsRibbon v-if="this.$userdata.get('layout') == 'ribbon'" />

  <v-main v-if="this.$userdata.get('layout') !== 'ribbon'" class="bg-main">
    <Apps />
    <AppTrayArea />
  </v-main>
  <v-main class="d-flex flex-column" v-else>
    <!-- Layout de abas (botão do cabeçalho): fundo na cor do tema escolhido
         (claro ou escuro, como nas versões anteriores) com o logo no centro -->
    <v-sheet
      :color="$theme.primary()"
      width="100%"
      height="100%"
      class="d-flex align-center justify-center"
    >
      <img src="@/assets/imgs/logo.svg" class="lj-ribbon-logo" alt="" aria-hidden="true" />
    </v-sheet>
    <AppTrayArea horizontal />
  </v-main>

  <AppFooter />
</template>

<script>
import AppSystemBar from "@/layout/SystemBar.vue";
import AppHeader from "@/layout/Header.vue";
import AppFooter from "@/layout/Footer.vue";
import AppMenu from "@/layout/Menu.vue";
import ProjectionPanel from "@/components/ProjectionPanel.vue";
import AppModules from "@/layout/Modules.vue";
import AppAlert from "@/layout/Alert.vue";
import MediaChoiceDialog from "@/components/MediaChoiceDialog.vue";
import Apps from "@/layout/Apps.vue";
import AppsRibbon from "@/layout/AppsRibbon.vue";
import AppTrayArea from "@/layout/TrayArea.vue";

export default {
  name: "MainPage",
  components: {
    AppSystemBar,
    AppHeader,
    AppFooter,
    AppMenu,
    ProjectionPanel,
    AppModules,
    AppAlert,
    MediaChoiceDialog,
    Apps,
    AppsRibbon,
    AppTrayArea,
  },
  mounted() {
    // Fonte do app web (Noto Sans) só na janela principal — ver fonts.css
    document.documentElement.classList.add("lj-main-ui");

    //Carregar os dados salvos
    this.$userdata.load();

    //Carrega o tema
    const theme_mode = this.$userdata.get("theme_mode") || "manual";
    this.$appdata.set("theme_mode", theme_mode);

    if (theme_mode === "auto" && window.matchMedia) {
      const applyAutoTheme = () => {
        const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        const theme_id = prefersDark
          ? (this.$userdata.get("theme_dark") || "dark")
          : (this.$userdata.get("theme_light") || "light");
        this.$vuetify.theme.global.name = theme_id;
        this.$appdata.set("theme", theme_id);
        this.$appdata.set("is_dark", this.$vuetify.theme.global.current.dark);
      };
      applyAutoTheme();
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyAutoTheme);
    } else {
      let theme = this.$userdata.get("theme");
      if (theme != "") {
        this.$vuetify.theme.global.name = theme;
        this.$appdata.set("theme", theme);
      }
    }
    this.$appdata.set("is_dark", this.$vuetify.theme.global.current.dark);

    //Carrega o idioma
    let lang = this.$userdata.get("language");
    if (lang != "") {
      this.$i18n.locale = lang;
    } else {
      this.$userdata.set("language", this.$i18n.locale.value);
    }

    //Checa se está em modo de desenvolvimento
    let is_dev = import.meta.env.VITE_APP_MODE == "development";
    this.$appdata.set("is_dev", is_dev);

    if (!is_dev) {
      //Prevenir REFRESH
      window.addEventListener("beforeunload", (event) => {
        event.preventDefault();
        event.returnValue = "";
      });
    }

    //Checa as plataformas
    this.$appdata.set(
      "is_mobile",
      this.$vuetify.display.platform.android ||
        this.$vuetify.display.platform.ios,
    );

    // is_desktop / is_online já são definidos no estado inicial do Vuex
    // (src/store/state.js) com base no user-agent — não precisamos sobrescrever aqui.

    window.addEventListener("message", (event) => {
      if (event.origin === window.location.origin) {
        if (event.data == "mounted") {
          const popup = this.$appdata.get("popup");
          if (popup) {
            const data = this.$appdata.getFlatten();
            Object.keys(data).map((item) => {
              popup.postMessage(
                { param: item, value: data[item] },
                window.location.origin,
              );
            });
            //popup.postMessage({ all: data }, window.location.origin);
          }
        } else if (event.data == "closed") {
          // A janela (browser) já fechou sozinha — limpa o estado de vez
          // (não é o "desligamento suave" do botão de tela).
          this.$popup.shutdown();
        }
      }
    });

    /*********************************************************************/
    /*********************************************************************/
    /* ********************* PROVISORIO ******************************** */
    if (is_dev) {
      //const self = this;
      setTimeout(function () {
        //self.$media.open({ id_music: 112, mode: "audio", minimized: false });
        //self.$modules.open("clock");
        //self.$modules.open("collections");
        //self.$media.openAlbum(9);
      }, 100);
    }
    /*********************************************************************/
    /*********************************************************************/
  },
};
</script>

<style>
.lj-ribbon-logo {
  /* Cores originais do logo, centralizado */
  max-height: min(45%, 285px);
  max-width: 60%;
  pointer-events: none;
  user-select: none;
}

main {
  display: flex !important;
  flex: auto !important;
  align-items: stretch !important;
  --v-layout-top: 0 !important;
  padding-top: 0 !important;
  overflow: auto !important;
}
</style>
