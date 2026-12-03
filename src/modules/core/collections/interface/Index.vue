<template>
  <ModuleContainer
    ref="moduleContainer"
    :manifest="manifest"
    @show="show"
    @close="close"
  >
    <template v-slot:header>
      <div class="lj-musics__head">
        <v-text-field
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

        <!-- Celular: botão que abre a lista de categorias (sem rolagem lateral) -->
        <v-bottom-sheet v-if="mobile" v-model="cat_sheet">
          <template v-slot:activator="{ props: sheetProps }">
            <button type="button" class="lj-coll__picker" v-bind="sheetProps">
              <v-icon icon="mdi-shape-outline" size="20" class="lj-coll__picker-icon" />
              <span class="lj-coll__picker-text">
                <span class="lj-coll__picker-label">{{ t("category") }}</span>
                <span class="lj-coll__picker-value">{{ current_category }}</span>
              </span>
              <v-icon icon="mdi-chevron-down" size="22" />
            </button>
          </template>

          <v-card rounded="t-xl" class="lj-coll__sheet">
            <div class="lj-coll__sheet-handle" />
            <div class="lj-coll__sheet-title">{{ t("category") }}</div>
            <v-list density="comfortable" class="py-0">
              <v-list-item
                v-for="category in [...categories, { id_category: 0, name: t('all_collections') }]"
                :key="category.id_category"
                :active="isActive(category.id_category)"
                :color="$theme.primary()"
                rounded="lg"
                class="mx-2"
                @click="
                  setCategory(category.id_category);
                  cat_sheet = false;
                "
              >
                <template v-slot:prepend>
                  <v-icon
                    :icon="
                      category.id_category == 0
                        ? 'mdi-view-grid-outline'
                        : 'mdi-album'
                    "
                  />
                </template>
                <v-list-item-title class="font-weight-medium">
                  {{ category.name }}
                </v-list-item-title>
                <template v-slot:append>
                  <span class="lj-coll__sheet-count">
                    {{ countOf(category.id_category) }}
                  </span>
                  <v-icon
                    v-if="isActive(category.id_category)"
                    icon="mdi-check"
                    class="ms-2"
                  />
                </template>
              </v-list-item>
            </v-list>
          </v-card>
        </v-bottom-sheet>

        <div v-else class="lj-musics__filters lj-coll__cats">
          <span class="lj-musics__label">{{ t("category") }}</span>
          <v-chip
            v-for="category in categories"
            :key="category.id_category"
            :color="isActive(category.id_category) ? $theme.primary() : undefined"
            :variant="isActive(category.id_category) ? 'flat' : 'tonal'"
            size="small"
            class="lj-musics__chip lj-coll__cat"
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
            class="lj-musics__chip lj-coll__cat"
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

    <template v-slot:footer>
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
export default {
  name: manifest.id,
  data: () => ({
    categories: [],
    lang: null,
    id_category: null,
    search: "",
    cat_sheet: false,
    loading: false,
    error: null,
  }),
  computed: {
    /*show() {
      let module = this.$modules.get(manifest.id);
      return module.show;
    },*/
    mobile() {
      return this.$vuetify.display.width <= 600;
    },
    current_category() {
      if (this.search) return this.t("all_collections");
      if (!this.id_category) return this.t("all_collections");
      return (
        this.categories.find((c) => c.id_category == this.id_category)?.name ||
        this.t("all_collections")
      );
    },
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
      // Com busca: procura em todas as coletâneas (nome e subtítulo).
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
  },
  methods: {
    async loadData() {
      this.id_category = null;
      this.categories = [];
      this.loading = true;

      this.categories = await this.$database.get(
        `${this.$i18n.locale}_categories`,
      );

      if (this.categories == null) {
        this.$modules.close(this.module_id);
        return;
      }

      if (this.categories.length > 0) {
        this.categories.sort((a, b) => a.order - b.order);
        this.id_category = this.categories[0].id_category;
      } else {
        this.id_category = 0;
      }

      this.lang = this.$i18n.locale;
      this.loading = false;
    },
    setCategory(id = null) {
      this.id_category = id;
      this.search = "";
    },
    countOf(id) {
      if (!id) return this.all_albums.length;
      return (
        this.categories.find((c) => c.id_category == id)?.albums?.length || 0
      );
    },
    isActive(id) {
      if (this.search) return false;
      return id == 0 ? !this.id_category : this.id_category == id;
    },
    openAlbum(id_album) {
      this.$media.openAlbum(id_album);
    },
    async show(value) {
      if (value && this.lang != this.$i18n.locale) {
        await this.loadData();
      } else if (
        value &&
        this.categories.length > 0 &&
        this.id_category == null
      ) {
        this.id_category = this.categories[0].id_category;
      }
    },
    close() {
      //Se fechar a janela, não manter o histórico.
      this.id_category = null;
      this.search = "";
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
  return moduleContainer.value?.t(key) || key;
};
</script>
<!-- ########################################################### -->
<!-- ########################################################### -->
<!-- ########################################################### -->

<style scoped>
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
.lj-coll__card:focus-visible {
  box-shadow:
    0 0 0 3px rgb(var(--v-theme-surface)),
    0 0 0 5px rgb(var(--v-theme-primary));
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

/* ---------- Seletor de categoria (celular) ---------- */
.lj-coll__picker {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 8px 12px 8px 14px;
  border: 0;
  border-radius: 12px;
  text-align: left;
  font: inherit;
  cursor: pointer;
  color: rgb(var(--v-theme-on-surface));
  background: rgba(var(--v-theme-primary), 0.08);
}
.lj-coll__picker-icon {
  color: rgb(var(--v-theme-primary));
}
.lj-coll__picker-text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}
.lj-coll__picker-label {
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  opacity: 0.6;
}
.lj-coll__picker-value {
  font-size: 0.95rem;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: rgb(var(--v-theme-primary));
}
.lj-coll__sheet {
  padding-bottom: calc(12px + var(--safe-bottom, 0px));
}
.lj-coll__sheet-handle {
  width: 40px;
  height: 4px;
  margin: 10px auto 6px;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.2);
}
.lj-coll__sheet-title {
  padding: 4px 20px 8px;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(var(--v-theme-on-surface), 0.6);
}
.lj-coll__sheet-count {
  min-width: 28px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
  background: rgba(var(--v-theme-on-surface), 0.08);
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
</style>