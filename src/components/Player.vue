<template>
  <v-card
    theme="dark"
    class="w-100 pa-0 ma-0 d-flex align-center lj-player"
    :class="`lj-player--${location}`"
    :rounded="0"
  >
    <div
      v-if="location == 'footer' && $vuetify.display.width > 800"
      class="lj-player__now"
      :title="$t('modules.media.general.open')"
      @click="maximize()"
    >
      <span
        v-if="media.config.image && $vuetify.display.width > 900"
        class="lj-player__cover"
      >
        <img :src="$path.file(media.config.image)" alt="" />
      </span>
      <div class="lj-player__meta">
        <span class="lj-player__title">{{ media.config.title }}</span>
        <span v-if="media.config.subtitle" class="lj-player__sub">
          {{ media.config.subtitle }}
          <template v-if="media.config.track > 0">
            · {{ $t("modules.media.general.track") }}
            {{ media.config.track }}
          </template>
        </span>
      </div>
    </div>

    <div class="d-flex flex-column flex-grow-1">
      <div class="d-flex align-center justify-center py-1 flex-grow-1">
        <v-btn
          v-for="(button, key) in buttons"
          :key="key"
          v-show="
            button.show &&
            (compact === false || (compact === true && !button.compact))
          "
          :disabled="media.loading || button.disabled"
          :icon="button.icon"
          :color="button.highlight ? 'white' : ''"
          @click="button.click"
          @shortkey="button.click"
          v-shortkey="button.shortkey"
          :variant="button.highlight ? 'flat' : 'text'"
          class="ma-1 lj-player__btn"
          :class="{ 'lj-player__main': button.highlight }"
          :size="button.highlight ? 'default' : 'small'"
        />
      </div>
      <div
        v-if="media.config.audio"
        class="d-flex align-center justify-center py-1 px-3"
      >
        <div class="text-right lj-player__time">
          {{ $datetime.shortTime(media.config.current_time) }}
        </div>
        <div class="flex-grow-1 px-2">
          <v-progress-linear
            v-model="media.config.progress"
            rounded
            clickable
            :indeterminate="media.loading"
            :height="6"
            class="lj-player__bar"
            :stream="!media.loading"
            :buffer-value="media.config.buffered"
            :color="
              media.config.is_paused
                ? 'warning'
                : media.config.volume <= 0
                ? 'red'
                : 'info'
            "
            @click="changeProgress"
          />
        </div>
        <div class="text-left lj-player__time">
          {{ $datetime.shortTime(media.config.duration) }}
        </div>
      </div>
      <div
        v-if="!media.config.audio && location == 'footer'"
        class="d-flex align-center justify-center py-1 px-3"
      >
        <small class="text-center">
          {{ slide_text }}
        </small>
      </div>
    </div>
    <div class="d-flex flex-column">
      <div class="d-flex align-center justify-end pa-1 flex-grow-1">
        <v-menu
          v-if="location !== 'fullscreen' && $vuetify.display.width > 350"
        >
          <template v-slot:activator="{ props }">
            <v-btn
              v-if="wide"
              variant="tonal"
              size="small"
              rounded="pill"
              :color="mode.color"
              v-bind="props"
              :prepend-icon="mode.tray_icon"
              append-icon="mdi-chevron-down"
              class="lj-player__mode"
              :text="mode.title"
            />
            <v-btn
              v-else
              variant="text"
              size="small"
              :color="mode.color"
              v-bind="props"
              :icon="mode.tray_icon"
            />
          </template>

          <v-list>
            <template v-for="(mode, key) in menu_modes" :key="key">
              <v-divider v-if="mode.title == '-'" />
              <v-list-item
                v-else
                :active="mode.active"
                :disabled="mode.disabled"
                @click="mode.click"
              >
                <template v-slot:prepend>
                  <v-icon :icon="mode.icon"></v-icon>
                </template>
                {{ mode.title }}
              </v-list-item>
            </template>
          </v-list>
        </v-menu>

        <!-- Coletânea tocando em sequência: troca de música -->
        <template v-if="queue && location !== 'fullscreen'">
          <v-btn
            v-if="!compact"
            variant="text"
            size="small"
            icon="mdi-skip-backward"
            :disabled="!$media.hasPrevTrack()"
            :title="$t('modules.media.fullscreen.prev_track')"
            @click="$media.prevTrack()"
          />
          <v-btn
            variant="text"
            size="small"
            icon="mdi-skip-forward"
            :disabled="!$media.hasNextTrack()"
            :title="`${$t('modules.media.fullscreen.next_track')} (${queue.index + 1}/${queue.ids.length})`"
            @click="$media.nextTrack()"
          />
        </template>

        <v-menu v-if="this.media.minimized && !compact">
          <template v-slot:activator="{ props }">
            <v-btn
              variant="tonal"
              size="small"
              rounded="pill"
              prepend-icon="mdi-format-list-numbered"
              class="lj-player__slide-btn"
              v-bind="props"
            >
              {{ media.config.slide_index + 1 }}/{{ slides.length }}
            </v-btn>
          </template>

          <v-list>
            <v-list-item
              v-for="(item, index) in slides"
              :key="index"
              :active="media.config.slide_index == index"
              @click="$media.goToSlide(index)"
            >
              <template v-slot:prepend>
                <v-chip size="small" class="mr-2">{{ index + 1 }}</v-chip>
              </template>

              <v-list-item-title v-if="item.cover">
                {{ item.lyric }}
              </v-list-item-title>
              <div
                class="text-caption text-truncate"
                v-else
                v-html="item.lyric"
              />
            </v-list-item>
          </v-list>
        </v-menu>

        <v-btn
          v-if="this.media.minimized"
          variant="text"
          size="small"
          icon="mdi-open-in-app"
          @click="maximize()"
        />
        <v-btn
          v-if="location == 'fullscreen'"
          variant="text"
          size="small"
          icon="mdi-fullscreen-exit"
          @click="fullscreen(false)"
        />
        <v-btn
          v-else-if="location == 'window'"
          variant="text"
          size="small"
          icon="mdi-fullscreen"
          @click="fullscreen()"
        />
        <LScreenBtn v-if="location !== 'fullscreen'" module="media" />

        <v-menu v-if="location !== 'fullscreen' && compact">
          <template v-slot:activator="{ props }">
            <v-btn
              icon="mdi-menu"
              variant="text"
              size="small"
              v-bind="props"
            ></v-btn>
          </template>

          <v-list>
            <v-list-item
              v-for="(button, key) in buttons.filter(
                (item) => item.compact == true
              )"
              :key="key"
              :disabled="media.loading || button.disabled"
              @click="button.click"
              @shortkey="button.click"
              v-shortkey="button.shortkey"
            >
              <v-icon :icon="button.icon" />
            </v-list-item>

            <v-divider v-if="$vuetify.display.width <= 350" />
            <template v-for="(mode, key) in menu_modes" :key="key">
              <v-divider
                v-if="mode.title == '-' && $vuetify.display.width <= 350"
              />
              <v-list-item
                v-else-if="$vuetify.display.width <= 350"
                :active="mode.active"
                :disabled="mode.disabled"
                @click="mode.click"
              >
                <v-icon :icon="mode.icon" />
              </v-list-item>
            </template>
          </v-list>
        </v-menu>

        <v-btn
          v-if="this.media.minimized"
          variant="text"
          size="small"
          icon="mdi-close"
          @click="close()"
        />
      </div>
      <div
        v-if="media.config.audio && !compact"
        class="d-flex align-center justify-center pa-1"
      >
        <div>
          <v-btn
            :disabled="media.loading"
            :icon="volume_icon"
            size="x-small"
            @click="toogleVolume"
            variant="text"
          />
        </div>
        <div class="flex-grow-1 px-2" style="min-width: 100px">
          <v-progress-linear
            v-model="media.config.volume"
            rounded
            clickable
            :height="6"
            class="lj-player__bar"
            color="white"
            @click="changeVolume"
          />
        </div>
      </div>
    </div>
  </v-card>
</template>

<script>
import LScreenBtn from "@/components/buttons/Screen.vue";

export default {
  name: "PlayerComponent",
  props: {
    location: String,
  },
  components: {
    LScreenBtn,
  },
  computed: {
    media() {
      return this.$modules.get("media");
    },
    slides() {
      return this.$media.slides();
    },
    queue() {
      return this.$media.queue();
    },
    has_instrumental_music() {
      return this.media.data.url_instrumental_music ? true : false;
    },
    buttons() {
      return [
        {
          show: this.media.config.audio,
          compact: true,
          disabled: false,
          highlight: false,
          icon: "mdi-rewind-10",
          click: () => this.rewind(),
          shortkey: {
            left: ["ctrl", "arrowleft"],
            up: ["ctrl", "arrowup"],
            pgup: ["ctrl", "pageup"],
          },
        },
        {
          show: true,
          compact: true,
          disabled: this.media.config.slide_index <= 0,
          highlight: false,
          icon: "mdi-page-first",
          click: () => this.first(),
          shortkey: ["home"],
        },
        {
          show: true,
          compact: false,
          disabled: this.media.config.slide_index <= 0,
          highlight: false,
          icon: "mdi-chevron-left",
          click: () => this.prev(),
          shortkey: {
            left: ["arrowleft"],
            up: ["arrowup"],
            pgup: ["pageup"],
          },
        },
        {
          show: this.media.config.audio,
          compact: false,
          disabled: this.media.config.is_fading,
          highlight: true,
          icon: this.media.config.is_paused ? "mdi-play" : "mdi-pause",
          click: () => this.play(),
          shortkey: ["space"],
        },
        {
          show: true,
          compact: false,
          disabled:
            this.media.config.slide_index >= this.media.config.last_slide - 1,
          highlight: false,
          icon: "mdi-chevron-right",
          click: () => this.next(),
          shortkey: {
            right: ["arrowright"],
            down: ["arrowdown"],
            pgdn: ["pagedown"],
          },
        },
        {
          show: true,
          compact: true,
          disabled:
            this.media.config.slide_index >= this.media.config.last_slide - 1,
          highlight: false,
          icon: "mdi-page-last",
          click: () => this.last(),
          shortkey: ["end"],
        },
        {
          show: this.media.config.audio,
          compact: true,
          disabled: false,
          highlight: false,
          icon: "mdi-fast-forward-10",
          click: () => this.forward(),
          shortkey: {
            right: ["ctrl", "arrowright"],
            down: ["ctrl", "arrowdown"],
            pgdn: ["ctrl", "pagedown"],
          },
        },
      ];
    },
    menu_modes() {
      return [
        {
          mode: "audio",
          title: this.$t("modules.media.general.sung"),
          color: "info",
          active: this.media.config.mode == "audio",
          icon: "mdi-play-box-multiple",
          tray_icon: "mdi-account-voice",
          click: () =>
            this.open({
              id_music: this.media.id_music,
              mode: "audio",
              minimized: this.media.minimized,
            }),
        },
        {
          mode: "instrumental",
          title: this.$t("modules.media.general.instrumental"),
          color: "success",
          active: this.media.config.mode == "instrumental",
          disabled: !this.has_instrumental_music,
          icon: "mdi-play-box-multiple-outline",
          tray_icon: "mdi-music-note",
          click: () =>
            this.open({
              id_music: this.media.id_music,
              mode: "instrumental",
              minimized: this.media.minimized,
            }),
        },
        {
          mode: "no_audio",
          title: this.$t("modules.media.general.no_audio"),
          color: "error",
          active: this.media.config.mode == "no_audio",
          icon: "mdi-checkbox-multiple-blank-outline",
          tray_icon: "mdi-music-off",
          click: () =>
            this.open({
              id_music: this.media.id_music,
              minimized: this.media.minimized,
            }),
        },
        { title: "-" },
        {
          title: this.$t("modules.media.general.lyric"),
          color: "error",
          icon: "mdi-text-box-outline",
          click: () => this.openLyric(),
        },
      ];
    },
    mode() {
      return this.menu_modes.filter(
        (item) => item.mode == this.media.config.mode
      )[0];
    },
    volume_icon: function () {
      switch (true) {
        case this.media.config.volume <= 0:
          return "mdi-volume-mute";
        case this.media.config.volume <= 20:
          return "mdi-volume-low";
        case this.media.config.volume <= 70:
          return "mdi-volume-medium";
        default:
          return "mdi-volume-high";
      }
    },
    slide_text: function () {
      if (!this.slides[this.media.config.slide_index]) return "";
      if (!this.slides[this.media.config.slide_index].lyric) return "";

      let text = this.slides[this.media.config.slide_index].lyric;
      text = text.replace(/<br>/gi, " / ").toUpperCase();
      return text;
    },
    is_mobile: function () {
      return this.$appdata.get("is_mobile");
    },
    compact: function () {
      return this.$vuetify.display.width <= 500;
    },
    // Botão de modo com o nome (Cantado/Playback/Sem áudio) em telas largas.
    wide: function () {
      return (
        (this.location == "window" && this.$vuetify.display.width > 900) ||
        (this.location == "footer" && this.$vuetify.display.width > 1200)
      );
    },
  },
  methods: {
    play() {
      if (this.media.config.is_paused) {
        this.$media.play();
      } else {
        this.$media.pause();
      }
    },
    rewind: function () {
      this.$media.advanceTime(-10);
    },
    first() {
      this.$media.firstSlide();
    },
    prev() {
      this.$media.prevSlide();
    },
    next() {
      this.$media.nextSlide();
    },
    last() {
      this.$media.lastSlide();
    },
    forward: function () {
      this.$media.advanceTime(+10);
    },
    open: function (data) {
      this.$media.open(data);
    },
    openLyric: function () {
      this.$media.openLyric();
    },
    maximize: function () {
      this.$media.maximize();
    },
    close: function () {
      this.$media.close();
    },
    changeProgress() {
      const time =
        (this.media.config.duration * this.media.config.progress) / 100;
      this.$media.goToTime(time);
    },
    fullscreen(value = true) {
      this.$media.fullscreen(value);
    },
    toogleVolume() {
      this.$media.toogleVolume();
    },
    changeVolume() {
      this.$media.setVolume(this.media.config.volume);
    },
  },
};
</script>

<style scoped>
.lj-player {
  background: linear-gradient(180deg, #18181b 0%, #0c0c0e 100%) !important;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.lj-player__btn {
  color: rgba(255, 255, 255, 0.82);
  transition:
    transform 0.12s ease,
    color 0.12s ease;
}
.lj-player__btn:hover:not(:disabled) {
  color: #fff;
}
.lj-player__main {
  color: #111 !important;
  box-shadow: 0 4px 14px rgba(255, 255, 255, 0.18);
}
.lj-player__main:hover:not(:disabled) {
  transform: scale(1.06);
}
.lj-player__time {
  min-width: 38px;
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.7);
}
.lj-player__bar {
  cursor: pointer;
  transition: height 0.12s ease;
}
.lj-player__bar:hover {
  height: 9px !important;
}
/* ---------- Rodapé (player minimizado) ---------- */
.lj-player--footer {
  padding: 6px 8px !important;
}
.lj-player__now {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 340px;
  min-width: 0;
  margin-right: 24px;
  padding: 4px 10px 4px 4px;
  border-radius: 14px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.lj-player__now:hover {
  background: rgba(255, 255, 255, 0.06);
}
.lj-player__cover {
  flex: 0 0 auto;
  width: 56px;
  height: 56px;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
}
.lj-player__cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.lj-player__meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}
.lj-player__title {
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lj-player__sub {
  font-size: 0.78rem;
  color: rgba(255, 255, 255, 0.6);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lj-player__slide-btn {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-transform: none;
  margin: 0 4px;
}

/* Celular: tudo numa linha só, sem estourar a largura. */
@media (max-width: 500px) {
  .lj-player__btn {
    margin: 2px !important;
  }
  .lj-player :deep(.v-btn--icon.v-btn--size-small) {
    width: 36px;
    height: 36px;
  }
}
.lj-player__mode {
  font-weight: 700;
  letter-spacing: 0.01em;
  text-transform: none;
}
</style>