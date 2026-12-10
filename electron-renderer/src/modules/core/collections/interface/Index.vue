<template>
  <ModuleContainer
    ref="moduleContainer"
    :manifest="manifest"
    @show="show"
    @close="close"
  >
    <template v-slot:header>
      <!-- Visual do app web (app-main): busca + categorias em chips -->
      <div class="lj-musics__head">
      <v-toolbar color="transparent" v-if="compact" class="w-100">
        <template v-slot:prepend>
          <v-menu>
            <template v-slot:activator="{ props }">
              <v-btn icon="$menu" v-bind="props" />
            </template>
            <v-list :color="$theme.primary()" class="d-flex flex-column h-100">
              <v-list-item
                v-for="category in categories"
                :key="category.id_category"
                :title="category.name"
                rounded="lg"
                :active="id_category == category.id_category"
                @click="setCategory(category.id_category)"
              />

              <v-divider />

              <v-list-item
                class="mt-auto"
                :title="t('all_collections')"
                rounded="lg"
                :active="id_category == 0"
                @click="setCategory(0)"
              />
            </v-list>
          </v-menu>
        </template>

        <template v-if="viewingCollection">
          <v-btn icon="mdi-arrow-left" variant="text" @click="closeCustomCollection" />
          <v-toolbar-title class="text-h6" :text="viewingCollection.nome" />
        </template>
        <v-toolbar-title
          v-else-if="!id_category || id_category == 0"
          class="text-h6"
          :text="t('all_collections')"
        />
        <v-toolbar-title
          v-else
          class="text-h6"
          :text="(categories || []).find((c) => c.id_category == id_category)?.name || ''"
        />
      </v-toolbar>

        <v-text-field
          v-if="!viewingCollection"
          v-model="search"
          :placeholder="t('search')"
          :error="!!search && !albums.length"
          :color="$theme.primary()"
          prepend-inner-icon="mdi-magnify"
          :append-inner-icon="search ? 'mdi-close-circle' : ''"
          variant="solo-filled"
          flat
          rounded="lg"
          density="comfortable"
          hide-details
          class="lj-musics__search lj-coll__search"
          @click:append-inner="search = ''"
        />

        <div v-if="!compact" class="lj-musics__filters lj-coll__cats">
          <span class="lj-musics__label">{{ t("category") }}</span>
          <v-chip
            v-for="category in categories"
            :key="category.id_category"
            :color="isActive(category.id_category) ? $theme.primary() : undefined"
            :variant="isActive(category.id_category) ? 'flat' : 'tonal'"
            size="small"
            class="lj-musics__chip"
            @click="setCategory(category.id_category)"
          >
            {{ category.name }}
          </v-chip>
          <span class="lj-musics__sep" />
          <v-chip
            :color="isActive(0) ? $theme.primary() : undefined"
            :variant="isActive(0) ? 'flat' : 'tonal'"
            prepend-icon="mdi-view-grid-outline"
            size="small"
            class="lj-musics__chip"
            @click="setCategory(0)"
          >
            {{ t("all") }}
          </v-chip>
        </div>
      </div>
    </template>

    <v-progress-linear
      v-if="loading"
      :color="$theme.primary()"
      indeterminate
    />

    <v-alert
      v-if="error"
      type="error"
      :text="error"
      variant="tonal"
      border="start"
      class="ma-2"
    />

    <!-- Coletânea personalizada aberta (ver openAlbum/openCustomCollection)
         — mesma tabela/menu por música de um álbum oficial de verdade (ver
         modules/core/album/interface/Index.vue), pra não abrir uma tela
         totalmente diferente (o módulo custom_collections) só pra ver o que
         tem numa coletânea. Oficiais usam o MusicMenuTable de verdade
         (id_music real); próprias abrem o slide_editor em modo apresentação
         (ver "presentationMode" lá). -->
    <div
      v-if="viewingCollection"
      class="ccv-root"
      :style="{ '--album-color': viewingCollection.cor || '#385F73' }"
    >
      <!-- Mesmo modo de lista do Hinário/álbum (visual do app web) -->
      <div class="ccv-head">
        <v-btn v-if="!compact" icon="mdi-arrow-left" variant="text" size="small" @click="closeCustomCollection" />
        <div class="ccv-info">
          <span class="ccv-title">{{ viewingCollection.nome }}</span>
          <span v-if="viewingCollectionItems.length" class="ccv-meta">
            {{ viewingCollectionItems.length }} {{ t("collections_musics") }}
          </span>
        </div>
        <v-btn
          class="ccv-play"
          :color="playingCustomCollection ? 'error' : 'white'"
          variant="flat"
          rounded="pill"
          :prepend-icon="playingCustomCollection ? 'mdi-stop' : 'mdi-play'"
          :disabled="!viewingCollectionItems.length"
          :style="playingCustomCollection ? undefined : { color: viewingCollection.cor || '#385F73' }"
          @click="toggleCustomCollectionPlayAll"
        >
          {{ playingCustomCollection ? t('actions.stop_all') : t('actions.play_all') }}
        </v-btn>
      </div>
      <v-progress-linear v-if="viewingCollectionLoading" indeterminate color="white" />
      <div v-else class="ccv-body">
        <div v-if="!viewingCollectionItems.length" class="text-center py-4" style="opacity:0.7">
          {{ t('data.empty_collection') }}
        </div>
        <table v-else class="ccv-list">
          <tbody>
            <tr
              v-for="(item, index) in viewingCollectionItems"
              :key="`${item.type}-${item.id}`"
              @click="playViewingItemDefault(item)"
            >
              <td class="ccv-num-cell">
                <span class="ccv-num">
                  <span class="ccv-num-text">{{ index + 1 }}</span>
                  <v-icon icon="mdi-play" class="ccv-num-play" />
                </span>
              </td>
              <td class="ccv-name">{{ item.name }}</td>
              <td class="ccv-time">{{ $datetime.shortTime(item.duration) }}</td>
              <td class="ccv-menu" @click.stop>
                <div class="d-flex justify-end">
                  <MusicMenuTable
                    v-if="item.type === 'official'"
                    color="#FFF"
                    :id_music="item.id_music"
                    :has_instrumental_music="item.has_instrumental_music"
                  />
                  <template v-else>
                    <v-btn icon="mdi-play-box-multiple" variant="text" color="#FFF" size="small" :title="t('actions.present')" @click="apresentarCustomSong(item)" />
                    <v-menu>
                      <template #activator="{ props }">
                        <v-btn icon="mdi-menu" variant="text" color="#FFF" size="small" v-bind="props" />
                      </template>
                      <v-list density="compact">
                        <v-list-item prepend-icon="mdi-pencil" :title="t('actions.edit_in_editor')" @click="editarCustomSong(item)" />
                      </v-list>
                    </v-menu>
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template v-else>
      <div class="lj-coll__grid">
        <button
          v-for="album in albums"
          :key="album.id_album"
          type="button"
          class="lj-coll__card"
          :style="{ '--album-color': album.color || '#385F73' }"
          :aria-label="album.name"
          @click="openAlbum(album.id_album)"
        >
          <span class="lj-coll__cover">
            <img
              v-if="album.url_image"
              :src="$path.file(album.url_image)"
              :alt="album.name"
              loading="lazy"
            />
            <v-icon v-else icon="mdi-album" size="40" />
            <span class="lj-coll__play">
              <v-icon icon="mdi-play" />
            </span>
          </span>
          <span class="lj-coll__info">
            <span class="lj-coll__name">{{ album.name }}</span>
            <span v-if="album.subtitle" class="lj-coll__sub">
              {{ album.subtitle }}
            </span>
          </span>
        </button>
      </div>

      <div v-if="search && !albums.length" class="lj-musics__empty">
        <v-icon icon="mdi-album" size="40" />
        <p>{{ t("not_found") }}</p>
      </div>
    </template>

    <template v-if="!viewingCollection" v-slot:footer>
      <div class="lj-musics__foot justify-end">
        <span class="lj-musics__count lj-musics__count--always">
          <b>{{ albums.length }}</b>
          {{ t("collections") }}
        </span>
      </div>
    </template>
  </ModuleContainer>
</template>

<script>
import CustomSongs from "@/helpers/CustomSongs";
import CustomSongsPlayback from "@/helpers/CustomSongsPlayback";
import MusicMenuTable from "@/components/MusicMenuTable.vue";

// Id sintético (não-numérico, propositalmente incompatível com id_category
// real do catálogo) da categoria "Coletâneas Personalizadas" — ver
// refreshCustomCollectionsCategory()/openAlbum() abaixo.
const CUSTOM_COLLECTIONS_CATEGORY_ID = "custom_collections";
// Capa da internet → arquivo local já resolvido (vale para a sessão toda, os dois idiomas)
const COVER_CACHE = new Map();

export default {
  name: manifest.id,
  components: { MusicMenuTable },
  data: () => ({
    categories: [],
    lang: null,
    id_category: null,
    loading: false,
    error: null,
    search: "",
    // Visualização de uma coletânea personalizada aberta (ver openAlbum/
    // openCustomCollection/closeCustomCollection) -- substitui a grade de
    // álbuns por uma tabela de músicas, igual um álbum oficial de verdade.
    viewingCollection: null,
    viewingCollectionItems: [],
    viewingCollectionLoading: false,
    officialMusicsCache: null,
    // "Reproduzir tudo" da coletânea aberta aqui -- mesmo mecanismo de
    // custom_collections/interface/Index.vue (fila sequencial, mistura
    // músicas próprias e oficiais), próprio pra esta tela não depender de
    // abrir o outro módulo só pra tocar tudo.
    playingCustomCollection: false,
    _customQueueItems: [],
    _customQueueIdx: -1,
    // Duração de música PRÓPRIA não é salva em disco (ver helpers/
    // CustomSongs.js — sem campo "duration") -- precisa ser lida do arquivo
    // de áudio (ver _getCustomSongDuration). Cache só em memória (por id),
    // pra não reabrir/reprobar o mesmo arquivo toda vez que a coletânea for
    // reaberta na mesma sessão.
    _customDurationCache: {},
  }),
  computed: {
    currentLocale() {
      return this.$i18n.locale?.value || this.$i18n.locale;
    },
    /*show() {
      let module = this.$modules.get(manifest.id);
      return module.show;
    },*/
    all_albums() {
      return [
        ...new Map(
          (this.categories || [])
            .reduce((acc, category) => acc.concat(category.albums || []), [])
            .map((album) => [album.id_album, album]),
        ).values(),
      ].sort((a, b) => this.$string.sort(a.name, b.name));
    },
    albums() {
      if (!this.categories) {
        return [];
      }
      // Com busca: procura em todas as coletâneas (nome e subtítulo)
      const term = this.$string.clean(this.search || "");
      if (term) {
        return this.all_albums.filter((album) =>
          this.$string
            .clean(`${album.name} ${album.subtitle || ""}`)
            .includes(term),
        );
      }
      if (!this.id_category) {
        return this.all_albums.map((album) => ({ ...album, subtitle: null }));
      }

      return (
        this.categories
          .filter((item) => item.id_category == this.id_category)[0]
          ?.albums.sort((a, b) => a.order - b.order) || []
      );
    },
    compact: function () {
      return this.$vuetify.display.width <= 600;
    },
    // Ver watchers abaixo — mesmo padrão de auto-stop do "Reproduzir tudo"
    // de custom_collections/interface/Index.vue.
    mediaShow() {
      return !!this.$appdata.get('modules.media.show');
    },
    mediaMinimized() {
      return !!this.$appdata.get('modules.media.minimized');
    },
    slideEditorShow() {
      return !!this.$appdata.get('modules.slide_editor.show');
    },
    slideEditorMinimized() {
      return !!this.$appdata.get('modules.slide_editor.minimized');
    },
  },
  watch: {
    currentLocale() {
      this.loadData();
    },
    mediaShow(now, prev) {
      if (prev && !now && this.playingCustomCollection && !this.mediaMinimized) this._stopCustomQueue();
    },
    mediaMinimized(now, prev) {
      if (prev && !now && this.playingCustomCollection && !this.mediaShow) this._stopCustomQueue();
    },
    slideEditorShow(now, prev) {
      if (prev && !now && this.playingCustomCollection && !this.slideEditorMinimized) this._stopCustomQueue();
    },
    slideEditorMinimized(now, prev) {
      if (prev && !now && this.playingCustomCollection && !this.slideEditorShow) this._stopCustomQueue();
    },
  },
  methods: {
    async loadData() {
      this.id_category = null;
      this.categories = [];
      this.loading = true;
      const token = (this._loadToken = (this._loadToken || 0) + 1);

      const categories = await this.$database.get(
        `${this.currentLocale}_categories`,
      );
      // Trocou de idioma de novo enquanto carregava: este resultado já não vale
      if (token !== this._loadToken) return;
      this.categories = categories;

      if (this.categories == null) {
        // Sem catálogo neste idioma: mostra a tela vazia (antes tentava fechar
        // um módulo "undefined" e quebrava ao reabrir)
        this.categories = [];
        this.loading = false;
        this.lang = this.currentLocale;
        await this.refreshCustomCollectionsCategory();
        return;
      }

      // Capas: antes eram resolvidas UMA A UMA (uma chamada ao processo
      // principal por álbum, em sequência) ANTES de mostrar a lista — com
      // centenas de álbuns, trocar a bandeira (pt/es) deixava as coletâneas
      // (inclusive a dos CDs oficiais do ano) demorando para aparecer. Agora a
      // lista aparece na hora e as capas chegam em paralelo, em segundo plano
      // (com cache: voltar a um idioma já aberto é instantâneo).
      this._resolveCoversInBackground(token);

      if (this.categories.length > 0) {
        this.categories.sort((a, b) => a.order - b.order);
        this.id_category = this.categories[0].id_category;
      } else {
        this.id_category = 0;
      }

      // Depois de escolher a categoria padrão acima (nunca a sintética).
      await this.refreshCustomCollectionsCategory();

      this.lang = this.$i18n.locale.value;
      this.loading = false;
    },
    async _resolveCoversInBackground(token) {
      const albums = [];
      for (const category of this.categories || []) {
        for (const album of category.albums || []) {
          if (!album.url_image) continue;
          const cached = COVER_CACHE.get(album.url_image);
          if (cached) album.url_image = cached;
          else albums.push(album);
        }
      }
      let next = 0;
      const worker = async () => {
        while (next < albums.length && token === this._loadToken) {
          const album = albums[next++];
          const original = album.url_image;
          try {
            const local = await this.$electron.mediaResolveImage(original);
            if (local) {
              COVER_CACHE.set(original, local);
              if (token === this._loadToken) album.url_image = local;
            }
          } catch { /* fica a capa da internet */ }
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
    },
    // "Coletâneas Personalizadas" (módulo custom_collections, sem álbuns/
    // categorias de verdade no catálogo) aparece aqui como mais uma
    // categoria, logo abaixo de "Diversas" — mesmo menu/grade de álbuns das
    // coletâneas do sistema, só que cada "álbum" é uma coletânea do usuário
    // (ver openAlbum abaixo pra abrir ela de verdade). Refeita a cada
    // abertura da janela (não só quando o idioma muda) pra refletir
    // coletâneas criadas/apagadas enquanto este módulo estava fechado.
    async refreshCustomCollectionsCategory() {
      const list = await CustomSongs.listCollections();
      const albums = await Promise.all(
        list.map(async (c, idx) => ({
          id_album: `custom:${c.id}`,
          name: c.nome,
          color: c.cor || "#385F73",
          url_image: c.capa
            ? await CustomSongs.resolveCollectionCoverUrl(c.id, c.capa).catch(() => "")
            : "",
          order: idx,
          subtitle: null,
        })),
      );
      const category = {
        id_category: CUSTOM_COLLECTIONS_CATEGORY_ID,
        name: this.$t("modules.collections.custom_collections_category"),
        order: 0,
        albums,
      };

      const existingIdx = this.categories.findIndex((c) => c.id_category === CUSTOM_COLLECTIONS_CATEGORY_ID);
      if (existingIdx !== -1) {
        this.categories.splice(existingIdx, 1, category);
        return;
      }
      const diversasIdx = this.categories.findIndex(
        (c) => this.$string.clean(c.name || "") === this.$string.clean("Diversas"),
      );
      const insertAt = diversasIdx !== -1 ? diversasIdx + 1 : this.categories.length;
      this.categories.splice(insertAt, 0, category);
    },
    setCategory(id = null) {
      // Clicar numa aba lateral (categoria) enquanto uma coletânea
      // personalizada está aberta (ver viewingCollection) deve sair dela e
      // mostrar a grade de álbuns da categoria clicada — igual clicar na
      // seta de voltar (closeCustomCollection) — em vez de ficar preso na
      // coletânea até o usuário clicar na seta manualmente.
      if (this.viewingCollection) {
        this.closeCustomCollection();
      }
      this.id_category = id;
      this.search = "";
    },
    isActive(id) {
      if (this.search) return false;
      return id == 0 ? !this.id_category : this.id_category == id;
    },
    openAlbum(id_album) {
      // "Álbuns" da categoria sintética (ver refreshCustomCollectionsCategory)
      // não existem no catálogo — mostra a tabela de músicas da coletânea
      // aqui mesmo (ver openCustomCollection), igual um álbum oficial de
      // verdade, em vez de pular pro módulo custom_collections.
      if (typeof id_album === "string" && id_album.startsWith("custom:")) {
        this.openCustomCollection(id_album.slice("custom:".length));
        return;
      }
      this.$media.openAlbum(id_album);
    },
    // ===== Visualização de coletânea personalizada (ver template acima) =====
    async openCustomCollection(collectionId) {
      this.viewingCollectionLoading = true;
      this.viewingCollection = null;
      this.viewingCollectionItems = [];
      try {
        const [collections, songs] = await Promise.all([
          CustomSongs.listCollections(),
          CustomSongs.listSongs(),
        ]);
        const collection = collections.find((c) => c.id === collectionId);
        if (!collection) return;
        if (!this.officialMusicsCache) await this._loadOfficialMusicsCache();
        const officialById = new Map(this.officialMusicsCache.map((m) => [Number(m.id_music), m]));
        const songsById = new Map(songs.map((s) => [s.id, s]));
        this.viewingCollection = collection;
        // Promise.all (não só .map síncrono): duração de música própria
        // precisa ler o arquivo de áudio (ver _getCustomSongDuration) -- não
        // trava a oficial, que já tem a duração pronta no catálogo.
        this.viewingCollectionItems = (await Promise.all((collection.items || [])
          .map(async (item) => {
            if (item.type === "official") {
              const m = officialById.get(Number(item.id));
              return {
                type: "official",
                id: Number(item.id),
                id_music: Number(item.id),
                name: m?.name || item.nome || "?",
                has_instrumental_music: m?.has_instrumental_music || false,
                duration: m?.duration || 0,
              };
            }
            const s = songsById.get(item.id);
            if (!s) return null;
            return { type: "custom", id: s.id, name: s.nome, song: s, duration: await this._getCustomSongDuration(s) };
          })))
          .filter(Boolean);
      } finally {
        this.viewingCollectionLoading = false;
      }
    },
    closeCustomCollection() {
      if (this.playingCustomCollection) this._stopCustomQueue();
      this.viewingCollection = null;
      this.viewingCollectionItems = [];
    },
    async _loadOfficialMusicsCache() {
      const locale = this.$i18n?.locale?.value || this.$i18n?.locale || "pt";
      const data = await this.$database.get(`${locale}_musics`);
      const arr = Array.isArray(data) ? data : Object.values(data || {});
      this.officialMusicsCache = arr;
    },
    // Clicar no NOME executa direto -- igual Álbum/Liturgia/Coletâneas
    // Personalizadas (ver core/album/interface/Index.vue#playDefault):
    // oficial toca no $media (mesmo que o MusicMenuTable "Cantado"); própria
    // abre o editor em modo apresentação (mesmo que o botão "Apresentar").
    playViewingItemDefault(item) {
      if (item.type === "official") {
        this.$media.open({ id_music: item.id_music, mode: "audio" });
      } else {
        this.apresentarCustomSong(item);
      }
    },
    // Duração de música própria não é salva em disco (ver comentário em
    // _customDurationCache) -- lida na hora criando um <audio> descartável só
    // pra ler a duração dos metadados, mesmo truque de helpers/VideoPlayer.js
    // #probeDuration (lá é vídeo; aqui é sempre áudio).
    async _getCustomSongDuration(song) {
      if (!song.audio_name) return 0;
      if (this._customDurationCache[song.id] != null) return this._customDurationCache[song.id];
      const url = await CustomSongs.resolveAudioUrl(song.id, song.audio_name);
      if (!url) return 0;
      const duration = await new Promise((resolve) => {
        const a = document.createElement("audio");
        a.preload = "metadata";
        const finish = (val) => { a.src = ""; resolve(val); };
        a.addEventListener("loadedmetadata", () => finish(a.duration || 0), { once: true });
        a.addEventListener("error", () => finish(0), { once: true });
        setTimeout(() => finish(0), 8000);
        a.src = url;
      });
      this._customDurationCache[song.id] = duration;
      return duration;
    },
    // Igual apresentar()/editar() de custom_collections/interface/Index.vue —
    // "Apresentar" abre em modo apresentação (sem ferramentas de edição),
    // "Editar" (no menu) abre o editor de verdade.
    apresentarCustomSong(item) {
      this.$appdata.set("modules.slide_editor.presentation_mode", true);
      this.$appdata.set("modules.slide_editor.pending_song_id", item.id);
      this.$appdata.set("modules.slide_editor.pending_autoplay", true);
      this.$modules.open("slide_editor");
      this.$popup.open("slide_editor");
    },
    editarCustomSong(item) {
      this.$appdata.set("modules.slide_editor.presentation_mode", false);
      this.$appdata.set("modules.slide_editor.pending_song_id", item.id);
      this.$modules.open("slide_editor");
    },
    // ===== "Reproduzir tudo" da coletânea aberta aqui =====
    // Mesma lógica de custom_collections/interface/Index.vue (fila
    // sequencial, mistura oficiais/próprias, encerra de vez no fim da fila)
    // — ver comentário lá pra detalhes de cada mecanismo usado.
    toggleCustomCollectionPlayAll() {
      if (this.playingCustomCollection) this._stopCustomQueue();
      else this._startCustomQueue();
    },
    _startCustomQueue() {
      const items = this.viewingCollectionItems;
      if (!items.length) return;
      this.playingCustomCollection = true;
      this._customQueueItems = items;
      this._playCustomQueueAt(0);
    },
    _playCustomQueueAt(idx) {
      const items = this._customQueueItems;
      if (idx < 0) idx = 0;
      if (idx >= items.length) {
        const lastItem = items[items.length - 1];
        if (lastItem?.type === "official") this.$media.endSong();
        else CustomSongsPlayback.stopAndClose?.();
        this._stopCustomQueue();
        return;
      }
      this._customQueueIdx = idx;
      const item = items[idx];
      const advance = () => this._playCustomQueueAt(idx + 1);

      if (item.type === "official") {
        CustomSongsPlayback.autoAdvance = null;
        CustomSongsPlayback.stopCurrent?.();
        this.$media._autoCloseCallback = advance;
        this.$media.open({ id_music: item.id, mode: "audio" });
        this.$popup.open("media");
      } else {
        this.$media._autoCloseCallback = null;
        if (this.mediaShow || this.mediaMinimized) this.$media.endSong();
        CustomSongsPlayback.autoAdvance = advance;
        this.$appdata.set("modules.slide_editor.presentation_mode", true);
        this.$appdata.set("modules.slide_editor.pending_song_id", item.id);
        this.$appdata.set("modules.slide_editor.pending_autoplay", true);
        this.$modules.open("slide_editor");
        this.$popup.open("slide_editor");
      }
    },
    _stopCustomQueue() {
      this.playingCustomCollection = false;
      this._customQueueIdx = -1;
      this._customQueueItems = [];
      if (this.$media) this.$media._autoCloseCallback = null;
      CustomSongsPlayback.autoAdvance = null;
    },
    async show(value) {
      if (value && this.lang != this.$i18n.locale.value) {
        await this.loadData();
      } else if (value) {
        if ((this.categories || []).length > 0 && this.id_category == null) {
          this.id_category = this.categories[0].id_category;
        }
        await this.refreshCustomCollectionsCategory();
      }
    },
    close() {
      //Se fechar a janela, não manter o histórico.
      this.id_category = null;
      this.search = "";
      if (this.playingCustomCollection) this._stopCustomQueue();
      this.viewingCollection = null;
      this.viewingCollectionItems = [];
    },
  },
  async mounted() {
    await this.loadData();
  },
};
</script>

<!-- ########################################################### -->
<!-- ####### SETUP OBRIGATÓRIA PARA INSTALAÇÃO DO MODULO ####### -->
<!-- ########################################################### -->
<script setup>
import manifest from "../manifest.json";
import ModuleContainer from "@/components/ModuleContainer.vue";
import { ref } from "vue";
const moduleContainer = ref(null);
const t = (key) => {
  if (!moduleContainer.value) {
    const tr = manifest.translations?.['pt'];
    if (tr) {
      const val = key.split('.').reduce((obj, k) => obj?.[k], tr);
      if (typeof val === 'string') return val;
    }
    return key;
  }
  const result = moduleContainer.value.t(key);
  return (result && result !== `modules.${manifest.id}.${key}`) ? result : key;
};
</script>
<!-- ########################################################### -->
<!-- ########################################################### -->
<!-- ########################################################### -->

<style scoped>
/* ---------- Grade de coletâneas (visual do app web / app-main) ---------- */
.lj-coll__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
  padding: 0 4px 14px;
}
.lj-coll__card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px;
  min-height: 124px;
  border: 0;
  border-radius: 16px;
  text-align: left;
  color: #fff;
  cursor: pointer;
  overflow: hidden;
  background:
    linear-gradient(135deg, rgba(255, 255, 255, 0.14), rgba(0, 0, 0, 0.18)),
    var(--album-color);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease;
  font: inherit;
}
.lj-coll__card:hover,
.lj-coll__card:focus-visible {
  transform: translateY(-3px);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22);
  outline: none;
}
.lj-coll__cover {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100px;
  height: 100px;
  border-radius: 12px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.2);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}
.lj-coll__cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.lj-coll__play {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
  opacity: 0;
  transition: opacity 0.18s ease;
}
.lj-coll__play .v-icon {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  font-size: 26px;
  color: var(--album-color);
  background: #fff;
}
.lj-coll__card:hover .lj-coll__play,
.lj-coll__card:focus-visible .lj-coll__play {
  opacity: 1;
}
.lj-coll__info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}
.lj-coll__name {
  font-size: 1.1rem;
  font-weight: 700;
  line-height: 1.25;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.lj-coll__sub {
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: rgba(255, 255, 255, 0.2);
}
@media (max-width: 600px) {
  .lj-coll__grid {
    grid-template-columns: 1fr;
    gap: 10px;
    padding: 0 0 10px;
  }
  .lj-coll__card {
    min-height: 0;
    padding: 10px;
    border-radius: 14px;
  }
  .lj-coll__cover {
    width: 72px;
    height: 72px;
    border-radius: 10px;
  }
  .lj-coll__name {
    font-size: 1rem;
  }
}

.ccv-root {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  color: #fff;
  border-radius: 20px;
  overflow: hidden;
  background:
    linear-gradient(160deg, rgba(255, 255, 255, 0.1), rgba(0, 0, 0, 0.35)),
    var(--album-color);
}
.ccv-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 18px 12px;
}
.ccv-info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ccv-title {
  font-size: 1.5rem;
  font-weight: 800;
  line-height: 1.15;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
}
.ccv-meta {
  font-size: 0.85rem;
  opacity: 0.8;
}
.ccv-play {
  font-weight: 700;
  text-transform: none;
}
.ccv-body {
  flex: 1 1 auto;
  padding: 4px 10px 14px;
  background: rgba(0, 0, 0, 0.18);
}
.ccv-list {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0 2px;
}
.ccv-list tr {
  cursor: pointer;
}
.ccv-list td {
  padding: 8px 6px;
  vertical-align: middle;
}
.ccv-list tr > td:first-child {
  border-radius: 12px 0 0 12px;
}
.ccv-list tr > td:last-child {
  border-radius: 0 12px 12px 0;
}
.ccv-list tr:hover > td {
  background-color: rgba(255, 255, 255, 0.1);
}
.ccv-num-cell {
  width: 52px;
}
.ccv-num {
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
}
.ccv-num-play {
  position: absolute;
  opacity: 0;
  font-size: 20px;
}
.ccv-list tr:hover .ccv-num {
  color: var(--album-color);
  background: #fff;
}
.ccv-list tr:hover .ccv-num-text {
  opacity: 0;
}
.ccv-list tr:hover .ccv-num-play {
  opacity: 1;
}
.ccv-name {
  font-weight: 600;
  font-size: 0.95rem;
}
.ccv-time {
  width: 60px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.75);
  white-space: nowrap;
}
.ccv-menu {
  width: 1%;
  white-space: nowrap;
  cursor: default;
}
.ccv-menu > div {
  opacity: 0.6;
  transition: opacity 0.15s ease;
}
.ccv-list tr:hover .ccv-menu > div {
  opacity: 1;
}
</style>
