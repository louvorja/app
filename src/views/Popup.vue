<template>
  <div
    class="w-100 h-100 lj-popup"
    style="background: #000"
    @click="enterFullscreen"
    @dblclick="exitFullscreen"
  >
    <component v-if="module" :is="loadModuleComponent()" />
    <!-- Nada sendo projetado: fundo de tela fixo (configurável). -->
    <WallpaperScreen v-else-if="wallpaper.enabled" :config="wallpaper" />

    <!-- Dica enquanto a janela não está em tela cheia -->
    <transition name="lj-popup-hint">
      <div v-if="!is_fullscreen && show_hint" class="lj-popup__hint">
        <v-icon icon="mdi-fullscreen" size="20" />
        {{ $t("popup.click_fullscreen") }}
      </div>
    </transition>
  </div>
</template>

<script>
import { defineAsyncComponent } from "vue";
import WallpaperScreen from "@/modules/core/wallpaper/components/WallpaperScreen.vue";

export default {
  name: "PopupPage",
  components: { WallpaperScreen },
  data: () => ({
    message: null,
    is_fullscreen: false,
    show_hint: true,
  }),
  computed: {
    module() {
      return this.$appdata.get("popup_module");
    },
    wallpaper() {
      return this.$userdata.get("modules.wallpaper") || {};
    },
  },
  methods: {
    loadModuleComponent() {
      return defineAsyncComponent(() => {
        // Try to load from modules interface directory
        return import(
          `@/modules/core/${this.module}/interface/Popup.vue`
        ).catch(() => {
          // Try to load from CUSTOM module interface directory
          return import(`@/modules/${this.module}/interface/Popup.vue`).catch(
            (e) => {
              this.$alert.error({
                text: "messages.error_import_module",
                error: e,
              });

              return null;
            }
          );
        });
      });
    },
    fullscreenElement() {
      return document.fullscreenElement || document.webkitFullscreenElement;
    },
    // Um clique na janela coloca a projeção em tela cheia.
    enterFullscreen() {
      if (this.fullscreenElement()) return;
      const el = document.documentElement;
      const request = el.requestFullscreen || el.webkitRequestFullscreen;
      request?.call(el)?.catch?.(() => {});
    },
    // Duplo clique sai da tela cheia (o Esc também funciona).
    exitFullscreen() {
      if (!this.fullscreenElement()) return;
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      exit?.call(document)?.catch?.(() => {});
    },
    onFullscreenChange() {
      this.is_fullscreen = !!this.fullscreenElement();
      if (!this.is_fullscreen) this.flashHint();
    },
    flashHint() {
      this.show_hint = true;
      clearTimeout(this.hint_timer);
      this.hint_timer = setTimeout(() => (this.show_hint = false), 5000);
    },
  },
  mounted() {
    this.$appdata.set("is_popup", true);

    document.addEventListener("fullscreenchange", this.onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", this.onFullscreenChange);
    this.flashHint();

    // Tenta abrir em fullscreen na tela onde a janela foi posicionada,
    // deixando a exibição pública pronta sem precisar de ação manual.
    document.documentElement.requestFullscreen?.().catch(() => {
      // Alguns navegadores exigem um gesto do usuário para permitir fullscreen;
      // nesse caso basta clicar na janela.
    });

    window.addEventListener("message", (event) => {
      if (event.origin === window.location.origin) {
        this.message = event.data;
        if (event.data.param) {
          this.$appdata.set(event.data.param, event.data.value);
        }
      }
    });

    window.opener.postMessage("mounted", window.location.origin);

    window.addEventListener("beforeunload", () => {
      window.opener?.postMessage("closed", window.location.origin);
    });
  },
  beforeUnmount() {
    document.removeEventListener("fullscreenchange", this.onFullscreenChange);
    document.removeEventListener(
      "webkitfullscreenchange",
      this.onFullscreenChange,
    );
    clearTimeout(this.hint_timer);
  },
};
</script>

<style scoped>
.lj-popup {
  position: relative;
  cursor: pointer;
}
.lj-popup__hint {
  position: fixed;
  left: 50%;
  bottom: 24px;
  z-index: 10;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 999px;
  font-size: 0.9rem;
  font-weight: 600;
  color: #fff;
  background: rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(8px);
  pointer-events: none;
}
.lj-popup-hint-enter-active,
.lj-popup-hint-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s ease;
}
.lj-popup-hint-enter-from,
.lj-popup-hint-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
