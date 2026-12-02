<template>
  <div class="d-flex flex-nowrap">
    <!-- Atalhos rápidos (desktop) -->
    <template v-if="!mobile">
      <v-btn
        v-for="(btn, key) in buttons"
        :key="key"
        :disabled="btn.disabled ? btn.disabled : false"
        variant="text"
        :color="color ? color : $theme.primary()"
        :icon="btn.icon"
        :title="btn.title"
        density="compact"
        class="mx-1"
        @click="btn.click"
      />
    </template>

    <!-- Desktop: ícone de opções abre a lista direto -->
    <v-menu v-if="!mobile" location="start">
      <template v-slot:activator="{ props }">
        <v-btn
          variant="text"
          :color="color ? color : $theme.primary()"
          icon="mdi-menu"
          density="compact"
          class="mx-1"
          v-bind="props"
        />
      </template>

      <v-list class="py-1">
        <template v-for="(item, key) in desktop_menu" :key="key">
          <v-divider v-if="item.title == '-'" class="my-1" />
          <v-list-item
            v-else
            :prepend-icon="item.icon"
            :title="item.title"
            :disabled="item.disabled ? item.disabled : false"
            @click="item.click"
          />
        </template>
      </v-list>
    </v-menu>

    <!-- Mobile: menu abre ao tocar na linha da música -->
    <v-menu
      v-else
      v-model="open"
      :target="target"
      location="bottom start"
      transition="scale-transition"
    >
      <v-list density="comfortable" min-width="230" class="py-1">
        <v-list-subheader v-if="name" class="lj-music-menu__title">
          {{ name }}
        </v-list-subheader>
        <!-- Dentro de uma coletânea: tocar todas as músicas dela -->
        <template v-if="playAll">
          <v-list-item
            prepend-icon="mdi-playlist-play"
            :title="$t('modules.album.play_all')"
            class="lj-music-menu__play-all"
            @click="playAll()"
          />
          <v-divider class="my-1" />
        </template>
        <v-list-item
          v-for="(item, key) in buttons"
          :key="key"
          :prepend-icon="item.icon"
          :title="item.title"
          :disabled="item.disabled ? item.disabled : false"
          @click="item.click"
        />
      </v-list>
    </v-menu>
  </div>
</template>

<script>
// Elementos dentro da linha que têm ação própria e não devem abrir o menu.
// (Chip só conta se for clicável — etiquetas informativas tocam a música.)
const OWN_ACTION =
  "button, a, input, select, textarea, .v-btn, .v-chip--link";

export default {
  name: "MusicMenuTableComponent",
  props: {
    id_music: Number,
    has_instrumental_music: [Boolean, Number],
    color: String,
    name: String,
    // Opcional (coletânea): no mobile vira o 1º item do menu.
    playAll: Function,
  },
  data: () => ({
    open: false,
    target: undefined,
    row: null,
  }),
  computed: {
    buttons() {
      return [
        {
          disabled: false,
          title: this.t("general.sung"),
          icon: "mdi-play-box-multiple",
          click: () =>
            this.$media.open({ id_music: this.id_music, mode: "audio" }),
        },
        {
          disabled: !this.has_instrumental_music,
          title: this.t("general.instrumental"),
          icon: "mdi-play-box-multiple-outline",
          click: () =>
            this.$media.open({ id_music: this.id_music, mode: "instrumental" }),
        },
        {
          disabled: false,
          title: this.t("general.no_audio"),
          icon: "mdi-checkbox-multiple-blank-outline",
          click: () => this.$media.open(this.id_music),
        },
        {
          disabled: false,
          title: this.t("general.lyric"),
          icon: "mdi-text-box-outline",
          click: () => this.$media.openLyric(this.id_music),
        },
      ];
    },
    desktop_menu() {
      return [
        ...this.buttons,
        { title: "-" },
        {
          title: this.t("menu.file_sung"),
          icon: "mdi-file-music",
          click: () => this.$media.openAudio(this.id_music),
        },
        {
          title: this.t("menu.file_instrumental"),
          icon: "mdi-file-music-outline",
          click: () =>
            this.$media.openAudio({
              id_music: this.id_music,
              mode: "instrumental",
            }),
          disabled: !this.has_instrumental_music,
        },
      ];
    },
    mobile() {
      return (
        this.$vuetify.display.width <= 550 || !!this.$appdata.get("is_mobile")
      );
    },
  },
  watch: {
    open(value) {
      this.row?.classList.toggle("lj-music-row--active", value && this.mobile);
    },
    mobile() {
      this.open = false;
      this.syncRow();
    },
  },
  methods: {
    t(key) {
      return this.$t(`modules.media.${key}`);
    },
    openAt(x, y) {
      this.target = [x, y];
      this.open = true;
    },
    syncRow() {
      if (!this.row) return;
      this.row.classList.add("lj-music-row");
      this.row.setAttribute("tabindex", "0");
    },
    playSung() {
      this.$media.open({ id_music: this.id_music, mode: "audio" });
    },
    // Mobile: abre as opções. Desktop: toca a versão cantada.
    onRowClick(e) {
      if (e.target.closest(OWN_ACTION)) return;
      if (this.mobile) this.openAt(e.clientX, e.clientY);
      else this.playSung();
    },
    onRowKeydown(e) {
      if (e.target !== this.row) return;
      if (e.key == "Enter" || e.key == " ") {
        e.preventDefault();
        if (!this.mobile) return this.playSung();
        const rect = this.row.getBoundingClientRect();
        this.openAt(rect.left + 16, rect.bottom);
      }
    },
  },
  mounted() {
    this.row = this.$el.closest?.("tr") || this.$el.parentElement;
    if (!this.row) return;
    this.syncRow();
    this.row.addEventListener("click", this.onRowClick);
    this.row.addEventListener("keydown", this.onRowKeydown);
  },
  beforeUnmount() {
    if (!this.row) return;
    this.row.removeEventListener("click", this.onRowClick);
    this.row.removeEventListener("keydown", this.onRowKeydown);
    this.row.classList.remove("lj-music-row", "lj-music-row--active");
    this.row.removeAttribute("tabindex");
    this.row.removeAttribute("title");
  },
};
</script>

<style>
/* Linha inteira da música é clicável (mobile: opções; desktop: toca cantado). */
.lj-music-row {
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.15s ease;
}
.lj-music-row:hover > td {
  background-color: rgba(var(--v-theme-on-surface), 0.05);
}
.lj-music-row:active > td,
.lj-music-row--active > td {
  background-color: rgba(var(--v-theme-on-surface), 0.1);
}
.lj-music-row:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
/* Mesmo padrão dos outros itens do menu (sem cor própria). */
.lj-music-menu__play-all {
  font-weight: 600;
}
.lj-music-menu__title {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 280px;
}
</style>
