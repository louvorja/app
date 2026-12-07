<template>
  <ModuleContainer
    ref="moduleContainer"
    :manifest="manifest"
    compact
    @close="close()"
    @scroll="onScroll"
    @hasScroll="hasScroll"
    :index="data.count"
  >
    <template v-slot:header>
      <!-- Visual do app web (app-main): busca + filtros em chips -->
      <div class="lj-musics__head">
        <v-text-field
          v-model="search"
          :placeholder="t('inputs.search')"
          :disabled="disabled"
          :hint="disabled ? t('inputs.search_disabled') : ''"
          :persistent-hint="disabled"
          :hide-details="!disabled"
          :error="!!search && data.filter_count <= 0"
          :color="$theme.primary()"
          prepend-inner-icon="mdi-magnify"
          :append-inner-icon="search ? 'mdi-close-circle' : ''"
          variant="solo-filled"
          flat
          rounded="lg"
          density="comfortable"
          class="lj-musics__search"
          @click:append-inner="search = ''"
        />

        <div class="lj-musics__filters">
          <span class="lj-musics__label">{{ t("inputs.search_in") }}</span>
          <v-chip
            v-for="f in search_fields"
            :key="f.key"
            :color="userdata.search[f.key] ? $theme.primary() : undefined"
            :variant="userdata.search[f.key] ? 'flat' : 'tonal'"
            :prepend-icon="userdata.search[f.key] ? 'mdi-check' : f.icon"
            size="small"
            class="lj-musics__chip"
            @click="userdata.search[f.key] = !userdata.search[f.key]"
          >
            {{ t(f.label) }}
          </v-chip>

          <span class="lj-musics__sep" />

          <v-chip
            :color="userdata.filter.instrumental_music ? $theme.primary() : undefined"
            :variant="userdata.filter.instrumental_music ? 'flat' : 'tonal'"
            :prepend-icon="userdata.filter.instrumental_music ? 'mdi-check' : 'mdi-microphone-off'"
            size="small"
            class="lj-musics__chip"
            @click="userdata.filter.instrumental_music = !userdata.filter.instrumental_music"
          >
            {{ t("inputs.filter_instrumental") }}
          </v-chip>
          <v-chip
            :color="userdata.filter.custom_collections ? $theme.primary() : undefined"
            :variant="userdata.filter.custom_collections ? 'flat' : 'tonal'"
            :prepend-icon="userdata.filter.custom_collections ? 'mdi-check' : 'mdi-folder-music-outline'"
            size="small"
            class="lj-musics__chip"
            @click="userdata.filter.custom_collections = !userdata.filter.custom_collections"
          >
            {{ t("inputs.filter_custom_collections") }}
          </v-chip>
        </div>
      </div>
    </template>

    <Table
      v-model="data"
      class="lj-musics__table"
      :class="{ 'lj-musics__table--compact': compact }"
      :search="search"
      :letter="letter"
      :searchable_fields="{
        name: search_name,
        lyric: search_lyric,
        albums_names: search_album,
        track: search_track,
      }"
      :filter="{ has_instrumental_music: filter_instrumental_music }"
      :disabled_albums="disabled_albums"
      :scroll="scroll"
      :has_scroll="has_scroll"
      sort_by="name"
      :file="`${$i18n.locale}_musics`"
    >
      <thead>
        <tr>
          <th class="lj-musics__th-icon" />
          <th class="text-left">{{ t("table.music_name") }}</th>
          <th v-if="!compact" class="text-left">
            {{ t("table.album_name") }}
          </th>
          <th class="text-right">{{ t("table.duration") }}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <!-- Linha inteira clicável (não só o nome) -- igual Álbum (nome
             mesclado até perto dos botões, ver core/album/interface/
             Index.vue#.am-music-name). Aqui não dá pra mesclar células (tem
             a coluna de Álbum no meio quando não compacto), então o clique
             vai na <tr> -- chips de álbum e os ícones do menu precisam de
             .stop pra não também disparar a execução por baixo deles. -->
        <tr
          v-for="item in data.data"
          :key="item.id_music"
          class="ms-music-row"
          @click="playDefault(item)"
        >
          <td class="lj-musics__icon-cell">
            <span class="lj-musics__avatar">
              <v-icon icon="mdi-music-note" class="lj-musics__note" />
              <v-icon icon="mdi-play" class="lj-musics__play" />
            </span>
          </td>
          <td>
            <div class="lj-musics__name">{{ item.name }}</div>
            <div v-if="compact" class="lj-musics__albums">
              <v-chip
                v-for="album in item.albums"
                :key="album.id_album"
                :color="$theme.primary()"
                variant="tonal"
                size="x-small"
                @click.stop="openAlbum(album.id_album)"
              >
                <span v-if="hymnTrack(album)" class="lj-musics__track">{{ hymnTrack(album) }}</span>
                {{ album.name }}
              </v-chip>
            </div>
          </td>
          <td v-if="!compact">
            <div class="lj-musics__albums">
              <v-chip
                v-for="album in item.albums"
                :key="album.id_album"
                :color="$theme.primary()"
                variant="tonal"
                size="small"
                :prepend-icon="hymnTrack(album) ? undefined : 'mdi-album'"
                @click.stop="openAlbum(album.id_album)"
              >
                <span v-if="hymnTrack(album)" class="lj-musics__track">{{ hymnTrack(album) }}</span>
                {{ album.name }}
              </v-chip>
            </div>
          </td>
          <td class="text-right lj-musics__duration">{{ $datetime.shortTime(item.duration) }}</td>
          <td>
            <div class="d-flex justify-end lj-musics__actions" @click.stop>
              <MusicMenuTable
                :id_music="item.id_music"
                :has_instrumental_music="item.has_instrumental_music"
              />
            </div>
          </td>
        </tr>
      </tbody>
    </Table>

    <div v-if="search && data.filter_count <= 0" class="lj-musics__empty">
      <v-icon icon="mdi-music-off" size="40" />
      <p>{{ t("data.not_found") }}</p>
    </div>

    <!-- Resultados de "Coletâneas Personalizadas" -- fonte totalmente
         separada do catálogo (arquivos do usuário, não a tabela pt_musics),
         então não dá pra usar o :filter/:searchable_fields da Table acima
         (ver DataTable.vue, filtra só DENTRO de um dataset já carregado).
         Clicar num resultado abre o módulo custom_collections já na
         coletânea que contém aquela música (mesmo deep-link usado por
         "Coletâneas" > categoria "Coletâneas Personalizadas", ver
         modules/core/collections/interface/Index.vue#openAlbum). -->
    <template v-if="userdata.filter.custom_collections && search">
      <v-divider class="my-1" />
      <div class="text-caption text-medium-emphasis px-3 pt-2 pb-1">
        {{ t("data.custom_collections_results") }}
      </div>
      <v-list v-if="customCollectionMatches.length" density="compact">
        <v-list-item
          v-for="song in customCollectionMatches"
          :key="song.id"
          :title="song.nome"
          rounded="lg"
          prepend-icon="mdi-folder-music-outline"
          @click="openCustomSong(song)"
        />
      </v-list>
      <div v-else class="text-caption text-medium-emphasis px-3 pb-2">
        {{ t("data.not_found") }}
      </div>
    </template>

    <!-- Resultados por número nos Hinários -- dois catálogos separados (ver
         hymnalMatches), cada um mostrado à parte com seu próprio nome, já
         que o mesmo número é uma música diferente em cada hinário. -->
    <template v-if="userdata.search.track && searchIsNumber">
      <v-divider class="my-1" />
      <div class="text-caption text-medium-emphasis px-3 pt-2 pb-1">
        {{ t("data.hymnal_results") }}
      </div>
      <template v-if="hymnalMatches.length">
        <div v-for="h in hymnalMatches" :key="h.id" class="px-3 pb-2">
          <div class="text-caption font-weight-bold mb-1">{{ h.name }}</div>
          <v-list density="compact">
            <v-list-item v-for="s in h.songs" :key="s.id_music" :title="s.name">
              <template v-slot:prepend>
                <v-chip size="small" class="mr-2" :color="$theme.primary()">{{ s.track }}</v-chip>
              </template>
              <template v-slot:append>
                <MusicMenuTable
                  :id_music="s.id_music"
                  :has_instrumental_music="s.has_instrumental_music"
                />
              </template>
            </v-list-item>
          </v-list>
        </div>
      </template>
      <div v-else class="text-caption text-medium-emphasis px-3 pb-2">
        {{ t("data.not_found") }}
      </div>
    </template>

    <template v-slot:footer>
      <div class="lj-musics__foot">
        <LetterPaginate v-model="letter" class="lj-musics__letters" />
        <span class="lj-musics__count">
          <b>{{ data.filter_count ?? 0 }}</b>
          {{ t("data.musics") }}
        </span>
      </div>
    </template>
  </ModuleContainer>
</template>

<script setup>
/* ########################################################### */
/* ####### INSTALAÇÃO DO MODULO ############################## */
/* ########################################################### */
import { ref, computed, getCurrentInstance } from "vue";
import manifest from "../manifest.json";
import ModuleContainer from "@/components/ModuleContainer.vue";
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
// Fallback com o mesmo formato (search/filter) usado abaixo -- necessário
// porque a ref "moduleContainer" só é preenchida num post-render effect (ver
// setRef() no runtime-core do Vue: o valor é atribuído via
// queuePostRenderEffect, não durante o mount em si), então no PRIMEIRO
// render deste componente -- que já avalia o slot "header" (search_name,
// disabled, etc.) e o template (v-model="userdata.search.name") -- o valor
// real ainda não existe. Sem esse fallback, ".search"/".filter" em undefined
// derruba esse primeiro render (a janela nunca chega a aparecer, embora
// modules.musics.show já esteja true).
const userdata = computed(() => {
  return moduleContainer.value?.userdata ?? { search: {}, filter: {} };
});
/* ########################################################### */
/* ########################################################### */
/* ########################################################### */

import { watch } from "vue";
import Table from "@/components/DataTable.vue";
import MusicMenuTable from "@/components/MusicMenuTable.vue";
import LetterPaginate from "@/components/LetterPagination.vue";
import CustomSongs from "@/helpers/CustomSongs";

/* -------------------------------------------------- */
/* STATE                                              */
/* -------------------------------------------------- */
const { proxy } = getCurrentInstance();

const search = ref("");
const data = ref([]);
const scroll = ref({});
const has_scroll = ref(false);
const letter = ref("");

// Filtros de busca em chips (visual do app web)
const search_fields = [
  { key: "name", label: "inputs.filter_name", icon: "mdi-format-title" },
  { key: "lyric", label: "inputs.filter_lyric", icon: "mdi-text" },
  { key: "album", label: "inputs.filter_album", icon: "mdi-album" },
  { key: "track", label: "inputs.filter_track", icon: "mdi-pound" },
];

// Número do hino na etiqueta do álbum (só para hinários)
function hymnTrack(album) {
  return album?.type == "hymnal" && album.pivot?.track
    ? Number(album.pivot.track)
    : null;
}

/* -------------------------------------------------- */
/* COMPUTEDS                                          */
/* -------------------------------------------------- */
const search_name = computed(() => {
  return userdata.value.search.name;
});

const search_lyric = computed(() => {
  return userdata.value.search.lyric;
});

const search_album = computed(() => {
  return userdata.value.search.album;
});

const search_track = computed(() => {
  return userdata.value.search.track;
});

const filter_instrumental_music = computed(() => {
  return userdata.value.filter.instrumental_music;
});

/* -------------------------------------------------- */
/* COLETÂNEAS PERSONALIZADAS (busca opcional)         */
/* -------------------------------------------------- */
// Carregado uma única vez, sob demanda (só quando o operador liga o
// checkbox pela primeira vez) -- são arquivos locais do usuário, não a
// tabela pt_musics já carregada pela Table acima, então não tem custo de
// rede, mas também não precisa ler disco à toa se ninguém usar isso.
const customSongs = ref([]);
const customCollectionsList = ref([]);
const customCollectionsLoaded = ref(false);

async function loadCustomCollectionsData() {
  if (customCollectionsLoaded.value) return;
  customCollectionsLoaded.value = true;
  customSongs.value = await CustomSongs.listSongs();
  customCollectionsList.value = await CustomSongs.listCollections();
}

watch(
  () => userdata.value.filter.custom_collections,
  (on) => { if (on) loadCustomCollectionsData(); },
  { immediate: true },
);

const customCollectionMatches = computed(() => {
  const q = proxy.$string.clean(search.value || "");
  if (!q) return [];
  return customSongs.value.filter((s) => proxy.$string.clean(s.nome || "").includes(q));
});

/* -------------------------------------------------- */
/* HINÁRIOS (busca por número)                        */
/* -------------------------------------------------- */
// Os dois hinários são catálogos SEPARADOS (categorias diferentes no banco,
// ver electron/sqlite-reader.js#_getHymnal) — o mesmo número (ex.: 100) é
// uma música diferente em cada um. A Table acima só carrega pt_musics
// (catálogo geral), então buscar por número dentro de um hinário específico
// não dá pra fazer com :searchable_fields/:filter dela (mesmo motivo das
// Coletâneas Personalizadas acima) — carrega os dois hinários à parte, sob
// demanda, só quando a busca parece um número E o filtro "Número" está
// ligado, e mostra cada resultado já identificando de qual hinário veio.
const hymnalDatasets = ref([]);
const hymnalDataLoaded = ref(false);

async function loadHymnalData() {
  if (hymnalDataLoaded.value) return;
  hymnalDataLoaded.value = true;
  const locale = proxy.$i18n?.locale?.value || proxy.$i18n?.locale || "pt";
  const [hymnal, hymnal1996] = await Promise.all([
    proxy.$database.get(`${locale}_hymnal`),
    proxy.$database.get(`${locale}_hymnal_1996`),
  ]);
  const toArray = (d) => (Array.isArray(d) ? d : Object.values(d || {}));
  hymnalDatasets.value = [
    { id: "hymnal", name: t("data.hymnal_name"), songs: toArray(hymnal) },
    { id: "hymnal_1996", name: t("data.hymnal_1996_name"), songs: toArray(hymnal1996) },
  ];
}

const searchIsNumber = computed(() => {
  const s = (search.value || "").trim();
  return s !== "" && !isNaN(s);
});

watch(
  [searchIsNumber, search_track],
  ([isNum, on]) => { if (isNum && on) loadHymnalData(); },
  { immediate: true },
);

const hymnalMatches = computed(() => {
  if (!searchIsNumber.value) return [];
  const num = Number(search.value);
  return hymnalDatasets.value
    .map((h) => ({ ...h, songs: h.songs.filter((s) => Number(s.track) === num) }))
    .filter((h) => h.songs.length);
});

// Álbuns desativados pelo operador (ver Menu.vue > "Gerenciar Álbuns") —
// músicas cujo(s) álbum(ns) estão TODOS desativados somem desta listagem
// (ver DataTable.vue#filterData, prop disabled_albums).
const disabled_albums = computed(() => {
  return proxy.$userdata.get("options.disabled_albums", []);
});

const disabled = computed(() => {
  return (
    !search_name.value &&
    !search_lyric.value &&
    !search_album.value &&
    !search_track.value
  );
});


const compact = computed(() => {
  return proxy.$vuetify.display.width <= 800;
});

/* -------------------------------------------------- */
/* METHODS                                            */
/* -------------------------------------------------- */
function onScroll(value) {
  scroll.value = value;
}

function hasScroll(value) {
  has_scroll.value = value;
}

function openAlbum(id_album) {
  proxy.$media.openAlbum(id_album);
}

// Clicar no nome executa direto -- igual Álbum/Liturgia/Coletâneas (ver
// core/album/interface/Index.vue#playDefault).
function playDefault(item) {
  proxy.$media.open({ id_music: item.id_music, mode: "audio" });
}

// Abre a coletânea personalizada que contém essa música (pode estar em mais
// de uma -- pega a primeira) no módulo custom_collections, já selecionada
// (mesmo deep-link de collections/interface/Index.vue#openAlbum). Sem
// nenhuma coletânea encontrada (música ainda não adicionada a nenhuma),
// abre o módulo mesmo assim, só sem apontar pra uma coletânea específica.
function openCustomSong(song) {
  const collection = customCollectionsList.value.find((c) =>
    (c.items || []).some((i) => i.type === "custom" && i.id === song.id)
  );
  if (collection) {
    proxy.$appdata.set("modules.custom_collections.open_collection_id", collection.id);
  }
  proxy.$modules.open("custom_collections");
}

function close() {
  search.value = "";
}
</script>

<style scoped>
/* Linha inteira clicável -- mesmo espírito do Álbum (clicar executa direto,
   hover com fundo), só que na <tr> toda em vez de mesclar células (ver
   template acima). */
.ms-music-row {
  cursor: pointer;
}
.ms-music-row:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.08);
}
</style>
