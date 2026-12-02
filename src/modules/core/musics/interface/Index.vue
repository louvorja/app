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
            :prepend-icon="
              userdata.filter.instrumental_music
                ? 'mdi-check'
                : 'mdi-microphone-off'
            "
            size="small"
            class="lj-musics__chip"
            @click="
              userdata.filter.instrumental_music =
                !userdata.filter.instrumental_music
            "
          >
            {{ t("inputs.filter_instrumental") }}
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
        <tr v-for="item in data.data" :key="item.id_music">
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
                class="lj-musics__album"
              >
                <span v-if="hymnTrack(album)" class="lj-musics__track">
                  {{ hymnTrack(album) }}
                </span>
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
                class="lj-musics__album"
              >
                <span v-if="hymnTrack(album)" class="lj-musics__track">
                  {{ hymnTrack(album) }}
                </span>
                {{ album.name }}
              </v-chip>
            </div>
          </td>
          <td class="text-right lj-musics__duration">
            {{ $datetime.shortTime(item.duration) }}
          </td>
          <td>
            <div class="d-flex justify-end lj-musics__actions">
              <MusicMenuTable
                :name="item.name"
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
defineOptions({ name: "MusicsIndex" });
import { ref, computed, watch, nextTick, getCurrentInstance } from "vue";
import manifest from "../manifest.json";
import ModuleContainer from "@/components/ModuleContainer.vue";
const moduleContainer = ref(null);
const t = (key) => {
  return moduleContainer.value?.t(key) || key;
};
const userdata = computed(() => {
  return moduleContainer.value?.userdata;
});
/* ########################################################### */
/* ########################################################### */
/* ########################################################### */

import Table from "@/components/DataTable.vue";
import MusicMenuTable from "@/components/MusicMenuTable.vue";
import LetterPaginate from "@/components/LetterPagination.vue";

/* -------------------------------------------------- */
/* STATE                                              */
/* -------------------------------------------------- */
const { proxy } = getCurrentInstance();

const search = ref("");
const data = ref([]);
const scroll = ref({});
const has_scroll = ref(false);
const letter = ref("");

const search_fields = [
  { key: "name", label: "inputs.filter_name", icon: "mdi-format-title" },
  { key: "lyric", label: "inputs.filter_lyric", icon: "mdi-text" },
  { key: "album", label: "inputs.filter_album", icon: "mdi-album" },
  { key: "track", label: "inputs.filter_track", icon: "mdi-pound" },
];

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

// Número do hino (só para hinários).
function hymnTrack(album) {
  return album?.type == "hymnal" && album.pivot?.track
    ? Number(album.pivot.track)
    : null;
}


// Toda vez que a tela abre: busca por Nome e Número marcados.
function resetSearchFields() {
  const s = userdata.value?.search;
  if (!s) return;
  s.name = true;
  s.lyric = false;
  s.album = false;
  s.track = true;
}

const stopInitialReset = watch(
  () => !!userdata.value?.search,
  (ready) => {
    if (!ready) return;
    resetSearchFields();
    nextTick(() => stopInitialReset());
  },
  { immediate: true },
);

function close() {
  search.value = "";
  resetSearchFields();
}
</script>

