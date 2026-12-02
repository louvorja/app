<template>
  <div
    class="lj-fs"
    :class="{ 'lj-fs--hidden': !visible }"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
    @pointermove="onPointerMove"
  >
    <!-- Dica de gesto (aparece uma vez ao entrar) -->
    <transition name="lj-fs-fade">
      <div v-if="showHint" class="lj-fs__hint">
        <v-icon icon="mdi-gesture-swipe-horizontal" size="20" />
        <span>{{ t("fullscreen.hint") }}</span>
      </div>
    </transition>

    <!-- Feedback visual de swipe -->
    <transition name="lj-fs-pop">
      <div
        v-if="swipeFeedback"
        :key="swipeFeedback.key"
        class="lj-fs__swipe"
        :class="`lj-fs__swipe--${swipeFeedback.dir}`"
      >
        <v-icon
          :icon="
            swipeFeedback.dir == 'next' ? 'mdi-chevron-right' : 'mdi-chevron-left'
          "
          size="44"
        />
      </div>
    </transition>

    <transition name="lj-fs-fade">
      <div v-show="visible" class="lj-fs__chrome">
        <!-- TOPO -->
        <header class="lj-fs__top lj-fs__interactive">
          <button
            type="button"
            class="lj-fs__btn lj-fs__btn--close"
            :aria-label="t('fullscreen.close')"
            :title="t('fullscreen.close')"
            @click="exit"
          >
            <v-icon icon="mdi-close" size="26" />
          </button>

          <div class="lj-fs__info">
            <div class="lj-fs__title">{{ config.title }}</div>
            <div v-if="config.subtitle" class="lj-fs__subtitle">
              {{ config.subtitle }}
              <span v-if="config.track > 0">
                · {{ t("general.track") }} {{ config.track }}
              </span>
            </div>
          </div>

          <div class="lj-fs__top-actions">
            <span v-if="mode_label" class="lj-fs__chip" :class="`lj-fs__chip--${config.mode}`">
              {{ mode_label }}
            </span>
            <span v-if="queue" class="lj-fs__chip lj-fs__chip--queue" :title="t('fullscreen.queue')">
              <v-icon icon="mdi-playlist-play" size="14" />
              {{ queue.index + 1 }}/{{ queue.ids.length }}
            </span>
            <button
              type="button"
              class="lj-fs__counter"
              :aria-label="t('fullscreen.slides')"
              @click="toggleSheet"
            >
              <v-icon icon="mdi-view-carousel-outline" size="18" />
              <span>{{ slide_index + 1 }}</span>
              <span class="lj-fs__counter-total">/ {{ total_slides }}</span>
            </button>
          </div>
        </header>

        <!-- RODAPÉ -->
        <footer class="lj-fs__bottom lj-fs__interactive">
          <template v-if="config.audio">
            <!-- Mesma barra de tempo do player padrão -->
            <div class="lj-fs__timeline">
              <span class="lj-fs__time">{{ $datetime.shortTime(config.current_time) }}</span>
              <div class="lj-fs__track">
                <v-progress-linear
                  v-model="config.progress"
                  rounded
                  clickable
                  :indeterminate="loading"
                  :height="10"
                  :stream="!loading"
                  :buffer-value="config.buffered"
                  :color="progress_color"
                  :aria-label="t('fullscreen.seek')"
                  @click="changeProgress"
                />
              </div>
              <span class="lj-fs__time">{{ $datetime.shortTime(config.duration) }}</span>
            </div>
          </template>

          <!-- Sem áudio: barra de progresso por slides -->
          <div v-else class="lj-fs__dots">
            <button
              v-for="(item, index) in slides"
              :key="index"
              type="button"
              class="lj-fs__dot"
              :class="{
                'lj-fs__dot--active': index == slide_index,
                'lj-fs__dot--past': index < slide_index,
              }"
              :aria-label="`${index + 1}`"
              @click="goTo(index)"
            />
          </div>

          <div class="lj-fs__toolbar">
            <!-- Esquerda: saltos de 10s -->
            <div class="lj-fs__toolbar-side">
              <template v-if="config.audio">
                <button
                  type="button"
                  class="lj-fs__btn lj-fs__btn--small"
                  :aria-label="t('fullscreen.rewind')"
                  @click="$media.advanceTime(-10)"
                >
                  <v-icon icon="mdi-rewind-10" size="22" />
                </button>
                <button
                  type="button"
                  class="lj-fs__btn lj-fs__btn--small"
                  :aria-label="t('fullscreen.forward')"
                  @click="$media.advanceTime(10)"
                >
                  <v-icon icon="mdi-fast-forward-10" size="22" />
                </button>
              </template>
            </div>

            <!-- Centro: transporte -->
            <div class="lj-fs__transport">
              <button
                type="button"
                class="lj-fs__btn lj-fs__btn--nav"
                :disabled="slide_index <= 0"
                :aria-label="t('fullscreen.prev')"
                @click="prev()"
              >
                <v-icon icon="mdi-skip-previous" size="28" />
              </button>

              <button
                v-if="config.audio"
                type="button"
                class="lj-fs__btn lj-fs__btn--play"
                :disabled="loading || config.is_fading"
                :aria-label="config.is_paused ? t('fullscreen.play') : t('fullscreen.pause')"
                @click="togglePlay"
              >
                <v-progress-circular v-if="loading" indeterminate size="28" width="3" />
                <v-icon
                  v-else
                  :icon="config.is_paused ? 'mdi-play' : 'mdi-pause'"
                  size="34"
                />
              </button>

              <button
                type="button"
                class="lj-fs__btn lj-fs__btn--nav"
                :disabled="slide_index >= total_slides - 1"
                :aria-label="t('fullscreen.next')"
                @click="next()"
              >
                <v-icon icon="mdi-skip-next" size="28" />
              </button>
            </div>

            <!-- Direita: faixas da coletânea + volume -->
            <div class="lj-fs__toolbar-side lj-fs__toolbar-side--end">
              <template v-if="queue">
                <button
                  type="button"
                  class="lj-fs__btn lj-fs__btn--small"
                  :disabled="!$media.hasPrevTrack()"
                  :aria-label="t('fullscreen.prev_track')"
                  :title="t('fullscreen.prev_track')"
                  @click="$media.prevTrack()"
                >
                  <v-icon icon="mdi-skip-backward" size="20" />
                </button>
                <button
                  type="button"
                  class="lj-fs__btn lj-fs__btn--small"
                  :disabled="!$media.hasNextTrack()"
                  :aria-label="t('fullscreen.next_track')"
                  :title="t('fullscreen.next_track')"
                  @click="$media.nextTrack()"
                >
                  <v-icon icon="mdi-skip-forward" size="20" />
                </button>
              </template>
              <template v-if="config.audio">
                <button
                  type="button"
                  class="lj-fs__btn lj-fs__btn--small"
                  :aria-label="t('fullscreen.mute')"
                  @click="$media.toogleVolume()"
                >
                  <v-icon :icon="volume_icon" size="22" />
                </button>
                <input
                  v-if="!is_touch"
                  class="lj-fs__volume"
                  type="range"
                  min="0"
                  max="100"
                  :value="config.volume"
                  :style="{ '--lj-fs-vol': `${config.volume}%` }"
                  :aria-label="t('fullscreen.volume')"
                  @input="$media.setVolume(Number($event.target.value))"
                />
              </template>
            </div>
          </div>
        </footer>
      </div>
    </transition>

    <!-- Painel de slides -->
    <transition name="lj-fs-sheet">
      <div
        v-if="sheet"
        class="lj-fs__sheet-backdrop lj-fs__interactive"
        @click.self="sheet = false"
      >
        <div class="lj-fs__sheet" role="dialog" :aria-label="t('fullscreen.slides')">
          <div class="lj-fs__sheet-head">
            <span>{{ t("fullscreen.slides") }}</span>
            <button
              type="button"
              class="lj-fs__btn lj-fs__btn--small"
              :aria-label="t('fullscreen.close')"
              @click="sheet = false"
            >
              <v-icon icon="mdi-close" size="20" />
            </button>
          </div>
          <div ref="sheetList" class="lj-fs__sheet-list">
            <button
              v-for="(item, index) in slides"
              :key="index"
              type="button"
              class="lj-fs__sheet-item"
              :class="{ 'lj-fs__sheet-item--active': index == slide_index }"
              @click="goTo(index, true)"
            >
              <span class="lj-fs__sheet-num">{{ index + 1 }}</span>
              <span
                class="lj-fs__sheet-text"
                v-html="item.cover ? escape(item.lyric) : item.lyric"
              />
            </button>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script>
const HIDE_DELAY = 3000;
const SWIPE_MIN = 60;
const TAP_MAX = 12;

export default {
  name: "FullscreenPlayerComponent",
  data() {
    return {
      visible: true,
      sheet: false,
      showHint: false,
      swipeFeedback: null,
      timeout: null,
      hintTimeout: null,
      swipeTimeout: null,
      pointer: null,
      wakeLock: null,
    };
  },
  computed: {
    media() {
      return this.$modules.get("media");
    },
    config() {
      return this.media.config;
    },
    loading() {
      return this.media.loading;
    },
    queue() {
      return this.$media.queue();
    },
    slides() {
      return this.$media.slides() || [];
    },
    slide_index() {
      return this.config.slide_index || 0;
    },
    total_slides() {
      return this.config.last_slide || this.slides.length;
    },
    is_touch() {
      return (
        this.$appdata.get("is_mobile") ||
        window.matchMedia?.("(pointer: coarse)").matches
      );
    },
    mode_label() {
      const labels = {
        audio: "general.sung",
        instrumental: "general.instrumental",
        no_audio: "general.no_audio",
      };
      return labels[this.config.mode] ? this.t(labels[this.config.mode]) : "";
    },
    progress_color() {
      if (this.config.is_paused) return "warning";
      if (this.config.volume <= 0) return "red";
      return "info";
    },
    volume_icon() {
      const volume = this.config.volume;
      if (volume <= 0) return "mdi-volume-mute";
      if (volume <= 20) return "mdi-volume-low";
      if (volume <= 70) return "mdi-volume-medium";
      return "mdi-volume-high";
    },
  },
  watch: {
    sheet(open) {
      if (open) {
        this.show(false);
        this.$nextTick(() => {
          const list = this.$refs.sheetList;
          const active = list?.querySelector(".lj-fs__sheet-item--active");
          active?.scrollIntoView({ block: "center" });
        });
      } else {
        this.scheduleHide();
      }
    },
  },
  methods: {
    t(key) {
      return this.$t(`modules.media.${key}`);
    },
    escape(text) {
      const d = document.createElement("div");
      d.textContent = text ?? "";
      return d.innerHTML;
    },

    /* Visibilidade dos controles */
    show(autoHide = true) {
      this.visible = true;
      clearTimeout(this.timeout);
      if (autoHide) this.scheduleHide();
    },
    hide() {
      clearTimeout(this.timeout);
      this.visible = false;
    },
    scheduleHide() {
      clearTimeout(this.timeout);
      if (this.sheet) return;
      this.timeout = setTimeout(this.hide, HIDE_DELAY);
    },
    isInteractive(target) {
      return !!target?.closest?.(".lj-fs__interactive");
    },

    /* Gestos: toque alterna controles, deslize troca slide */
    onPointerDown(e) {
      this.pointer = {
        x: e.clientX,
        y: e.clientY,
        type: e.pointerType,
        interactive: this.isInteractive(e.target),
      };
      if (this.pointer.interactive) this.show(false);
    },
    onPointerUp(e) {
      const start = this.pointer;
      this.pointer = null;
      if (!start) return;

      if (start.interactive) {
        this.scheduleHide();
        return;
      }

      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;

      if (Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) this.next(true);
        else this.prev(true);
        return;
      }

      if (Math.abs(dx) < TAP_MAX && Math.abs(dy) < TAP_MAX) {
        if (this.visible && start.type != "mouse") this.hide();
        else this.show();
      }
    },
    onPointerMove(e) {
      if (e.pointerType == "mouse" && !this.pointer) {
        if (this.isInteractive(e.target)) this.show(false);
        else this.show();
      }
    },
    onKeydown(e) {
      if (e.key == "Escape") {
        if (this.sheet) this.sheet = false;
        else this.exit();
      }
    },

    /* Ações */
    exit() {
      this.$media.fullscreen(false);
    },
    togglePlay() {
      if (this.config.is_paused) this.$media.play();
      else this.$media.pause();
    },
    prev(fromSwipe = false) {
      if (this.slide_index <= 0) return;
      this.$media.prevSlide();
      if (fromSwipe) this.flashSwipe("prev");
    },
    next(fromSwipe = false) {
      if (this.slide_index >= this.total_slides - 1) return;
      this.$media.nextSlide();
      if (fromSwipe) this.flashSwipe("next");
    },
    goTo(index, closeSheet = false) {
      this.$media.goToSlide(index);
      if (closeSheet) this.sheet = false;
    },
    toggleSheet() {
      this.sheet = !this.sheet;
    },
    flashSwipe(dir) {
      clearTimeout(this.swipeTimeout);
      this.swipeFeedback = { dir, key: Date.now() };
      this.swipeTimeout = setTimeout(() => (this.swipeFeedback = null), 450);
      navigator.vibrate?.(8);
    },
    changeProgress() {
      this.$media.goToTime((this.config.duration * this.config.progress) / 100);
    },

    /* Recursos do aparelho */
    async requestWakeLock() {
      try {
        this.wakeLock = await navigator.wakeLock?.request("screen");
      } catch {
        this.wakeLock = null;
      }
    },
    onVisibilityChange() {
      if (document.visibilityState == "visible") this.requestWakeLock();
    },
    lockLandscape() {
      if (!this.is_touch) return;
      screen.orientation?.lock?.("landscape").catch(() => {});
    },
  },
  mounted() {
    this.show();
    window.addEventListener("keydown", this.onKeydown);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.requestWakeLock();
    // A trava de orientação só funciona depois que o navegador entrou em tela cheia.
    setTimeout(this.lockLandscape, 300);

    if (this.is_touch && !this.$userdata.get("modules.media.fullscreen_hint_seen")) {
      this.showHint = true;
      this.hintTimeout = setTimeout(() => (this.showHint = false), 3500);
      this.$userdata.set("modules.media.fullscreen_hint_seen", true);
    }
  },
  beforeUnmount() {
    clearTimeout(this.timeout);
    clearTimeout(this.hintTimeout);
    clearTimeout(this.swipeTimeout);
    window.removeEventListener("keydown", this.onKeydown);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.wakeLock?.release?.().catch(() => {});
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Navegador sem suporte a unlock.
    }
  },
};
</script>

<style scoped>
.lj-fs {
  position: absolute;
  inset: 0;
  z-index: 9999;
  color: #fff;
  font-family: inherit;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.lj-fs--hidden {
  cursor: none;
}
/* Zera o estilo nativo de <button> (o Vuetify 4 não faz esse reset). */
:where(.lj-fs) :where(button) {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
}

.lj-fs__chrome {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;
  background: rgba(0, 0, 0, 0.12);
}
.lj-fs__chrome > * {
  pointer-events: auto;
}

/* ---------- Topo ---------- */
.lj-fs__top {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: max(12px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) 28px
    max(12px, env(safe-area-inset-left));
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0.78), rgba(0, 0, 0, 0));
}
.lj-fs__info {
  flex: 1;
  min-width: 0;
}
.lj-fs__title {
  font-size: 1.05rem;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lj-fs__subtitle {
  font-size: 0.8rem;
  opacity: 0.7;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lj-fs__top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.lj-fs__chip {
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.18);
}
.lj-fs__chip--audio {
  background: rgba(33, 150, 243, 0.28);
  border-color: rgba(33, 150, 243, 0.55);
}
.lj-fs__chip--instrumental {
  background: rgba(76, 175, 80, 0.28);
  border-color: rgba(76, 175, 80, 0.55);
}
.lj-fs__chip--no_audio {
  background: rgba(244, 67, 54, 0.26);
  border-color: rgba(244, 67, 54, 0.5);
}
.lj-fs__chip--queue {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
  background: rgba(246, 195, 42, 0.22);
  border-color: rgba(246, 195, 42, 0.55);
}
.lj-fs__counter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 999px;
  color: #fff;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  cursor: pointer;
  transition: background 0.2s;
}
.lj-fs__counter:hover {
  background: rgba(255, 255, 255, 0.2);
}
.lj-fs__counter-total {
  opacity: 0.6;
  font-weight: 400;
}

/* ---------- Botões ---------- */
.lj-fs__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: #fff;
  cursor: pointer;
  transition: transform 0.15s ease, background 0.2s ease, opacity 0.2s;
}
.lj-fs__btn:active:not(:disabled) {
  transform: scale(0.92);
}
.lj-fs__btn:disabled {
  opacity: 0.3;
  cursor: default;
}
.lj-fs__btn:focus-visible,
.lj-fs__counter:focus-visible,
.lj-fs__dot:focus-visible,
.lj-fs__sheet-item:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}
.lj-fs__btn--close {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.lj-fs__btn--close:hover {
  background: rgba(244, 67, 54, 0.85);
  border-color: transparent;
}
.lj-fs__btn--small {
  width: 44px;
  height: 44px;
  background: transparent;
}
.lj-fs__btn--small:hover {
  background: rgba(255, 255, 255, 0.12);
}

/* ---------- Transporte ---------- */
.lj-fs__btn--nav {
  width: 52px;
  height: 52px;
}
.lj-fs__btn--nav:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
}
.lj-fs__btn--play {
  width: 64px;
  height: 64px;
  color: #0b1220;
  background: #fff;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
}
.lj-fs__btn--play:disabled {
  opacity: 0.85;
}

/* ---------- Rodapé ---------- */
.lj-fs__bottom {
  padding: 32px max(16px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom))
    max(16px, env(safe-area-inset-left));
  background: linear-gradient(to top, rgba(0, 0, 0, 0.82), rgba(0, 0, 0, 0));
}
.lj-fs__timeline {
  display: flex;
  align-items: center;
  gap: 12px;
}
.lj-fs__time {
  min-width: 42px;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  opacity: 0.85;
  text-align: center;
}
.lj-fs__track {
  flex: 1;
  min-width: 0;
  padding: 8px 0;
}
.lj-fs__toolbar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
.lj-fs__toolbar-side {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.lj-fs__toolbar-side--end {
  justify-content: flex-end;
}
.lj-fs__transport {
  display: flex;
  align-items: center;
  gap: clamp(8px, 4vw, 28px);
}
.lj-fs__volume {
  --lj-fs-vol: 100%;
  width: 110px;
  height: 4px;
  border-radius: 4px;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  background: linear-gradient(
    to right,
    #fff var(--lj-fs-vol),
    rgba(255, 255, 255, 0.25) var(--lj-fs-vol)
  );
}
.lj-fs__volume::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
}
.lj-fs__volume::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border: none;
  border-radius: 50%;
  background: #fff;
}

/* Sem áudio: indicadores de slide */
.lj-fs__dots {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px 0 4px;
}
.lj-fs__dot {
  position: relative;
  width: 26px;
  height: 22px;
  cursor: pointer;
}
.lj-fs__dot::after {
  content: "";
  position: absolute;
  left: 3px;
  right: 3px;
  top: 9px;
  height: 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.25);
  transition: background 0.2s;
}
.lj-fs__dot--past::after {
  background: rgba(255, 255, 255, 0.6);
}
.lj-fs__dot--active::after {
  background: #f6c32a;
}

/* ---------- Painel de slides ---------- */
.lj-fs__sheet-backdrop {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  z-index: 2;
}
.lj-fs__sheet {
  width: min(560px, 100%);
  max-height: 70%;
  display: flex;
  flex-direction: column;
  border-radius: 20px 20px 0 0;
  background: rgba(18, 22, 32, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-bottom: none;
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  padding-bottom: env(safe-area-inset-bottom);
}
.lj-fs__sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 10px 6px 20px;
  font-weight: 600;
}
.lj-fs__sheet-list {
  overflow-y: auto;
  padding: 0 10px 12px;
  overscroll-behavior: contain;
}
.lj-fs__sheet-item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 8px 10px;
  border-radius: 12px;
  color: #fff;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s;
}
.lj-fs__sheet-item:hover {
  background: rgba(255, 255, 255, 0.07);
}
.lj-fs__sheet-item--active {
  background: rgba(246, 195, 42, 0.16);
}
.lj-fs__sheet-num {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-size: 0.8rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: rgba(255, 255, 255, 0.1);
}
.lj-fs__sheet-item--active .lj-fs__sheet-num {
  color: #0b1220;
  background: #f6c32a;
}
.lj-fs__sheet-text {
  font-size: 0.85rem;
  line-height: 1.35;
  opacity: 0.9;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* ---------- Dica e feedback ---------- */
.lj-fs__hint {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, 70px);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-radius: 999px;
  font-size: 0.8rem;
  white-space: nowrap;
  background: rgba(0, 0, 0, 0.65);
  pointer-events: none;
  z-index: 1;
}
.lj-fs__swipe {
  position: absolute;
  top: 50%;
  width: 72px;
  height: 72px;
  margin-top: -36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.5);
  pointer-events: none;
  z-index: 1;
}
.lj-fs__swipe--next {
  right: 8%;
}
.lj-fs__swipe--prev {
  left: 8%;
}

/* ---------- Transições ---------- */
.lj-fs-fade-enter-active,
.lj-fs-fade-leave-active {
  transition: opacity 0.25s ease;
}
.lj-fs-fade-enter-from,
.lj-fs-fade-leave-to {
  opacity: 0;
}
.lj-fs-pop-enter-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.lj-fs-pop-leave-active {
  transition: opacity 0.3s ease;
}
.lj-fs-pop-enter-from {
  opacity: 0;
  transform: scale(0.8);
}
.lj-fs-pop-leave-to {
  opacity: 0;
}
.lj-fs-sheet-enter-active,
.lj-fs-sheet-leave-active {
  transition: opacity 0.25s ease;
}
.lj-fs-sheet-enter-active .lj-fs__sheet,
.lj-fs-sheet-leave-active .lj-fs__sheet {
  transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.lj-fs-sheet-enter-from,
.lj-fs-sheet-leave-to {
  opacity: 0;
}
.lj-fs-sheet-enter-from .lj-fs__sheet,
.lj-fs-sheet-leave-to .lj-fs__sheet {
  transform: translateY(100%);
}

/* ---------- Telas pequenas / retrato ---------- */
@media (max-width: 600px) {
  .lj-fs__chip {
    display: none;
  }
  .lj-fs__chip.lj-fs__chip--queue {
    display: inline-flex;
  }
}
@media (max-width: 380px) {
  .lj-fs__btn--small {
    width: 38px;
    height: 38px;
  }
  .lj-fs__time {
    min-width: 34px;
  }
}
@media (max-height: 420px) {
  .lj-fs__top {
    padding-bottom: 16px;
  }
  .lj-fs__bottom {
    padding-top: 16px;
  }
  .lj-fs__btn--nav {
    width: 46px;
    height: 46px;
  }
  .lj-fs__btn--play {
    width: 54px;
    height: 54px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .lj-fs *,
  .lj-fs-fade-enter-active,
  .lj-fs-sheet-enter-active,
  .lj-fs-sheet-leave-active {
    transition: none !important;
  }
}
</style>
