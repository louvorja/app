<template>
  <l-window
    v-model="module.show"
    :title="t('title')"
    :icon="module.icon"
    closable
    minimizable
    compact
    @close="
      close();
      $modules.close(module_id);
    "
    @minimize="$modules.minimize(module_id)"
    @scroll="onScroll"
    @hasScroll="hasScroll"
    :index="data.count"
  >
    <template v-slot:header>
      <!-- Visual do app web (app-main) -->
      <div class="lj-musics__head">
        <v-text-field
          v-model="search"
          :placeholder="t('inputs.search')"
          :error="!!search && data.filter_count <= 0"
          :color="$theme.primary()"
          prepend-inner-icon="mdi-magnify"
          :append-inner-icon="search ? 'mdi-close-circle' : ''"
          variant="solo-filled"
          flat
          rounded="lg"
          density="comfortable"
          hide-details
          class="lj-musics__search"
          @click:append-inner="search = ''"
        />
      </div>
    </template>

    <l-table
      v-model="data"
      class="lj-musics__table lj-musics__table--hymnal"
      :search="search"
      letter=""
      :searchable_fields="{
        track: true,
        name: true,
      }"
      :scroll="scroll"
      :has_scroll="has_scroll"
      sort_by="track"
      :file="`${$i18n.locale}_hymnal_1996`"
    >
      <thead>
        <tr>
          <th class="lj-musics__th-icon text-center">Nº</th>
          <th class="text-left">{{ t("table.music_name") }}</th>
          <th class="text-right">{{ t("table.duration") }}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="item in data.data"
          :key="item.id_music"
          class="hy-row"
          @click="playDefault(item)"
        >
          <td class="lj-musics__icon-cell">
            <span class="lj-musics__avatar lj-musics__avatar--num">
              <span class="lj-musics__num">{{ item.track }}</span>
              <v-icon icon="mdi-play" class="lj-musics__play" />
            </span>
          </td>
          <td>
            <div class="lj-musics__name">{{ item.name }}</div>
          </td>
          <td class="text-right lj-musics__duration">
            {{ $datetime.shortTime(item.duration) }}
          </td>
          <td>
            <div class="d-flex justify-end lj-musics__actions" @click.stop>
              <l-music-menu-table
                :id_music="item.id_music"
                :has_instrumental_music="item.has_instrumental_music"
              />
            </div>
          </td>
        </tr>
      </tbody>
    </l-table>

    <div v-if="search && data.filter_count <= 0" class="lj-musics__empty">
      <v-icon icon="mdi-music-off" size="40" />
      <p>{{ t("data.not_found") }}</p>
    </div>

    <template v-slot:footer>
      <div class="lj-musics__foot justify-end">
        <span class="lj-musics__count lj-musics__count--always">
          <b>{{ data.filter_count ?? 0 }}</b>
          {{ t("data.hymns") }}
        </span>
      </div>
    </template>
  </l-window>
</template>

<script>
import manifest from "../manifest.json";

import LWindow from "@/components/Window.vue";
import LTable from "@/components/DataTable.vue";
import LMusicMenuTable from "@/components/MusicMenuTable.vue";

export default {
  name: "Hymnal1996Module",
  components: {
    LWindow,
    LTable,
    LMusicMenuTable,
  },

  data: () => ({
    search: "",
    data: [],
    scroll: {},
    has_scroll: false,
  }),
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

    classform() {
      return {
        group: "d-flex flex-wrap",
        group_item:
          "flex-shrink-1 flex-grow-1 d-flex flex-wrap justify-space-around",
      };
    },
    compact: function () {
      return this.$vuetify.display.width <= 800;
    },
  },
  methods: {
    /* METHODS OBRIGATÓRIOS - INÍCIO */
    /* NÃO MODIFICAR */
    t(text) {
      const key = `modules.${this.module_id}.${text}`;
      const result = this.$t(key);
      if (result === key) {
        if (text === 'title') return manifest.name || result;
        const locale = this.$i18n?.locale?.value || this.$i18n?.locale || 'pt';
        const storedManifest = this.$appdata.get(`modules.${this.module_id}.manifest`);
        const translations = storedManifest?.translations?.[locale] || storedManifest?.translations?.['pt'];
        if (translations) {
          const val = text.split('.').reduce((obj, k) => obj?.[k], translations);
          if (typeof val === 'string') return val;
        }
      }
      return result;
    },
    /* METHODS OBRIGATÓRIOS - FIM */

    onScroll(data) {
      this.scroll = data;
    },
    hasScroll(data) {
      this.has_scroll = data;
    },
    close() {
      //Se fechar a janela, não manter o histórico de pesquisa.
      this.search = "";
    },
    // Clicar no nome executa direto -- igual Álbum/Liturgia/Coletâneas (ver
    // core/album/interface/Index.vue#playDefault).
    playDefault(item) {
      this.$media.open({ id_music: item.id_music, mode: "audio" });
    },
  },
};
</script>

<style scoped>
/* Linha inteira clicável: executa o hino */
.hy-row {
  cursor: pointer;
}
</style>
