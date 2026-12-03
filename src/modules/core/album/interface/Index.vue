<template>
  <!-- Coletânea: janela compacta (no celular ocupa a tela toda). -->
  <v-dialog
    :model-value="!!module.show"
    :fullscreen="compact"
    max-width="760"
    scrollable
    transition="dialog-bottom-transition"
    class="lj-album-overlay"
    @update:model-value="(v) => !v && close()"
  >
    <v-card
      class="lj-album"
      :class="{ 'lj-album--full': compact }"
      :style="{ '--album-color': color }"
      theme="dark"
    >
      <!-- Cabeçalho -->
      <div class="lj-album__head">
        <span class="lj-album__cover">
          <img
            v-if="module?.data?.url_image"
            :src="$path.file(module.data.url_image)"
            :alt="module?.data?.name"
          />
          <v-icon v-else icon="mdi-album" size="40" />
        </span>

        <div class="lj-album__info">
          <span class="lj-album__overline">{{ t("collection") }}</span>
          <h2 class="lj-album__title">{{ module?.data?.name }}</h2>
          <span v-if="!loading && musics.length" class="lj-album__meta">
            {{ musics.length }}
            {{ musics.length == 1 ? t("music") : t("musics") }}
            <template v-if="total_time"> · {{ total_time }}</template>
          </span>
        </div>

        <v-btn
          icon="mdi-close"
          variant="text"
          size="small"
          class="lj-album__close"
          :title="t('close')"
          @click="close()"
        />
      </div>

      <!-- No mobile o "Reproduzir todas" fica no menu de cada música. -->
      <div v-if="!compact && !loading && musics.length" class="lj-album__actions">
        <v-btn
          class="lj-album__play"
          color="white"
          variant="flat"
          rounded="pill"
          prepend-icon="mdi-play"
          :text="t('play_all')"
          :style="{ color: color }"
          @click="playAll"
        />
      </div>

      <!-- Músicas -->
      <v-card-text class="lj-album__body">
        <v-progress-linear v-if="loading" color="white" indeterminate />

        <table v-else class="lj-album__list">
          <tbody>
            <tr v-for="item in musics" :key="item.id_music">
              <td class="lj-album__num-cell">
                <span class="lj-album__num">
                  <span class="lj-album__num-text">{{ item.track }}</span>
                  <v-icon icon="mdi-play" class="lj-album__num-play" />
                </span>
              </td>
              <td class="lj-album__name">{{ item.name }}</td>
              <td class="lj-album__time">
                {{ $datetime.shortTime(item.duration) }}
              </td>
              <td class="lj-album__menu">
                <div class="d-flex justify-end">
                  <MusicMenuTable
                    color="#FFF"
                    :play-all="playAll"
                    :name="item.name"
                    :id_music="item.id_music"
                    :has_instrumental_music="item.has_instrumental_music"
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script>
import manifest from "../manifest.json";

import MusicMenuTable from "@/components/MusicMenuTable.vue";

export default {
  name: "AlbumModule",
  components: {
    MusicMenuTable,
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
    userdata() {
      return new Proxy(
        {},
        {
          get: (_, key) => {
            return this.$userdata.get(`modules.${this.module.id}.${key}`, null);
          },
          set: (_, key, value) => {
            this.$userdata.set(`modules.${this.module.id}.${key}`, value);
            return true;
          },
        },
      );
    },
    /* COMPUTEDS OBRIGATÓRIAS - FIM */
    loading() {
      return this.$appdata.get("modules.album.loading");
    },
    musics() {
      return this.module?.data?.musics || [];
    },
    color() {
      return this.module?.data?.color || "#385F73";
    },
    // Duração total da coletânea (ex.: "11 min" / "1 h 05 min").
    total_time() {
      const total = this.musics.reduce(
        (acc, m) => acc + this.toSeconds(m.duration),
        0,
      );
      if (!total) return "";
      const h = Math.floor(total / 3600);
      const min = Math.round((total % 3600) / 60);
      return h ? `${h} h ${String(min).padStart(2, "0")} min` : `${min} min`;
    },
    compact() {
      return (
        this.$vuetify.display.width <= 550 || !!this.$appdata.get("is_mobile")
      );
    },
  },
  methods: {
    /* METHODS OBRIGATÓRIOS - INÍCIO */
    /* NÃO MODIFICAR */
    t(text) {
      return this.$t(`modules.${this.module_id}.${text}`);
    },
    /* METHODS OBRIGATÓRIOS - FIM */
    toSeconds(time) {
      if (!time) return 0;
      if (!isNaN(time)) return Number(time);
      return String(time)
        .split(":")
        .map(Number)
        .reduce((acc, n) => acc * 60 + (n || 0), 0);
    },
    close() {
      this.$media.closeAlbum();
    },
    playAll() {
      this.$media.playAll({
        musics: this.musics,
        id_album:
          this.module.data.id_album ??
          this.$appdata.get("modules.album.id_album"),
        mode: "audio",
      });
    },
  },
};
</script>

<style>
/* Fundo atrás da janela da coletânea mais escuro. */
.lj-album-overlay > .v-overlay__scrim {
  background: #000 !important;
  opacity: 0.72 !important;
}
</style>

<style scoped>
.lj-album {
  color: #fff !important;
  border-radius: 20px !important;
  overflow: hidden;
  background:
    linear-gradient(160deg, rgba(255, 255, 255, 0.1), rgba(0, 0, 0, 0.35)),
    var(--album-color) !important;
  box-shadow: 0 25px 60px -12px rgba(0, 0, 0, 0.45);
  max-height: 85vh;
}
.lj-album--full {
  border-radius: 0 !important;
  max-height: none;
}

/* ---------- Cabeçalho ---------- */
.lj-album__head {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 22px 22px 14px;
}
.lj-album__cover {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 112px;
  height: 112px;
  border-radius: 14px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.25);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.lj-album__cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.lj-album__info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.lj-album__overline {
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  opacity: 0.75;
}
.lj-album__title {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 800;
  line-height: 1.15;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.lj-album__meta {
  font-size: 0.85rem;
  opacity: 0.8;
}
.lj-album__close {
  align-self: flex-start;
  margin: -8px -8px 0 0;
}
.lj-album__actions {
  padding: 0 22px 14px;
}
.lj-album__play {
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: none;
}

/* ---------- Lista ---------- */
.lj-album__body {
  padding: 4px 10px 14px !important;
  background: rgba(0, 0, 0, 0.18);
}
.lj-album__list {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0 2px;
}
.lj-album__list td {
  padding: 8px 6px;
  vertical-align: middle;
}
.lj-album__list tr > td:first-child {
  border-radius: 12px 0 0 12px;
}
.lj-album__list tr > td:last-child {
  border-radius: 0 12px 12px 0;
}
.lj-album__list tr:hover > td,
.lj-album__list :deep(tr.lj-music-row--active > td) {
  background-color: rgba(255, 255, 255, 0.1) !important;
}
.lj-album__num-cell {
  width: 52px;
}
.lj-album__num {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  font-weight: 800;
  font-size: 0.9rem;
  font-variant-numeric: tabular-nums;
  background: rgba(255, 255, 255, 0.14);
  transition: background-color 0.15s ease;
}
.lj-album__num-play {
  position: absolute;
  opacity: 0;
  font-size: 20px;
}
.lj-album__num-text {
  transition: opacity 0.15s ease;
}
.lj-album__list tr:hover .lj-album__num {
  color: var(--album-color);
  background: #fff;
}
.lj-album__list tr:hover .lj-album__num-text {
  opacity: 0;
}
.lj-album__list tr:hover .lj-album__num-play {
  opacity: 1;
}
.lj-album__name {
  font-weight: 600;
  font-size: 0.95rem;
}
.lj-album__time {
  width: 60px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.75);
  white-space: nowrap;
}
.lj-album__menu {
  width: 1%;
  white-space: nowrap;
}
.lj-album__menu > div {
  opacity: 0.6;
  transition: opacity 0.15s ease;
}
.lj-album__list tr:hover .lj-album__menu > div {
  opacity: 1;
}

@media (max-width: 550px) {
  .lj-album__head {
    gap: 14px;
    padding: 16px 16px 12px;
  }
  .lj-album__cover {
    width: 80px;
    height: 80px;
    border-radius: 12px;
  }
  .lj-album__title {
    font-size: 1.3rem;
  }
  .lj-album__actions {
    padding: 0 16px 12px;
  }
  .lj-album__play {
    width: 100%;
  }
  .lj-album__menu > div {
    opacity: 1;
  }
}
</style>
