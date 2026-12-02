<template>
  <l-window
    v-model="module.show"
    :title="scripturalReference(bible)"
    :icon="module.icon"
    closable
    minimizable
    compact
    @close="
      close();
      $modules.close(module_id);
    "
    @minimize="$modules.minimize(module_id)"
    @resize="resize"
    :index="loading"
  >
    <template v-slot:customize>
      <l-customization-tools
        :module="module"
        :items="[
          {
            name: t('customization.background'),
            items: [
              'background_color',
              ['image', 'image_opacity', 'image_fit'],
            ],
          },
          {
            name: t('customization.align'),
            items: [['horizontal_align', 'vertical_align']],
          },
          {
            name: t('customization.text'),
            items: [['font', 'font_size', 'font_color']],
          },
          {
            name: t('customization.reference'),
            items: [
              ['reference_font', 'reference_font_size', 'reference_font_color'],
            ],
          },
          { name: t('customization.window'), items: ['border_spacing'] },
        ]"
      />
    </template>

    <template v-slot:system_buttons>
      <LScreenBtn module="bible" />
    </template>

    <!-- Cabeçalho: versão, modo bilíngue e histórico -->
    <template v-slot:header>
      <div class="bible-header">
        <v-select
          v-model="bible.id_bible_version"
          :items="versions_list"
          item-value="value"
          item-title="title"
          :label="t('version')"
          variant="outlined"
          density="compact"
          hide-details
          class="bible-header__version"
        />
        <v-checkbox-btn
          v-if="!compact"
          v-model="show_history"
          :label="t('show_history')"
          density="compact"
          class="bible-header__history"
        />
      </div>

      <!-- Mobile: livro, capítulo e versículos em seletores -->
      <div v-if="compact" class="bible-compact-fields">
        <v-autocomplete
          v-model="bible.id_bible_book"
          :items="books ?? []"
          item-value="id_bible_book"
          item-title="name"
          :custom-filter="bookFilter"
          auto-select-first
          :label="t('book')"
          prepend-inner-icon="mdi-book-open-page-variant"
          variant="outlined"
          density="compact"
          hide-details
        />
        <div class="bible-compact-fields__row">
          <v-select
            v-model="bible.chapter"
            :items="chaptersList()"
            item-value="id"
            item-title="value"
            :label="t('chapter')"
            prepend-inner-icon="mdi-bookmark"
            variant="outlined"
            density="compact"
            hide-details
          />
          <v-menu :close-on-content-click="false" location="bottom end">
            <template v-slot:activator="{ props }">
              <button v-bind="props" type="button" class="bible-verses-trigger">
                <v-icon icon="mdi-format-list-numbered" size="18" />
                <span class="bible-verses-trigger__text">{{ versesSummary }}</span>
                <v-icon icon="mdi-chevron-down" size="18" />
              </button>
            </template>
            <v-card class="bible-verses-options" rounded="lg">
              <v-checkbox-btn
                v-for="v in versesList()"
                :key="v.id"
                :model-value="bible.verses.includes(v.id)"
                :label="String(v.value)"
                density="compact"
                @update:model-value="toggleVerse(v.id)"
              />
            </v-card>
          </v-menu>
        </div>
      </div>
    </template>

    <div class="bible-layout" :class="{ 'bible-layout--compact': compact }" :style="{ height: height ? `${height}px` : '100%' }">
      <template v-if="!compact">
        <!-- Coluna Livros -->
        <div class="bible-col bible-col--books">
          <div class="bible-col__search">
            <v-autocomplete
              v-model="bible.id_bible_book"
              :items="books ?? []"
              item-value="id_bible_book"
              item-title="name"
          :custom-filter="bookFilter"
          auto-select-first
              :placeholder="t('book')"
              prepend-inner-icon="mdi-book-open-page-variant"
              variant="outlined"
              density="compact"
              hide-details
            />
          </div>
          <div class="bible-col__grid">
            <v-skeleton-loader
              v-for="n in 10"
              v-show="loading_book"
              :key="n"
              class="bible-card"
              width="100"
              height="80"
            />
            <button
              v-for="b in books"
              :id="`listBook_${b.id_bible_book}`"
              :key="b.id_bible_book"
              type="button"
              class="bible-card bible-card--book"
              :class="b.id_bible_book == bible.id_bible_book ? 'is-filled' : 'is-tonal'"
              :style="cardColors(b.color)"
              :title="b.name"
              @click="selBook(b.id_bible_book)"
            >
              <span class="bible-card__abbr">{{ b.abbreviation }}</span>
              <span class="bible-card__name">{{ b.name }}</span>
            </button>
          </div>
        </div>

        <!-- Coluna Capítulos -->
        <div class="bible-col bible-col--chapters">
          <div class="bible-col__grid">
            <button
              v-for="chapter in chapters"
              :id="`listChapter_${chapter}`"
              :key="chapter"
              type="button"
              class="bible-card bible-card--chapter"
              :class="chapter == bible.chapter ? 'is-filled' : 'is-tonal'"
              :style="cardColors(book?.color)"
              @click="selChapter(chapter)"
            >
              {{ chapter }}
            </button>
          </div>
        </div>
      </template>

      <!-- Coluna Versículos -->
      <div class="bible-col bible-col--verses">
        <div v-if="!compact" class="bible-col__search">
          <v-text-field
            v-model="verse_filter"
            :placeholder="t('locate')"
            prepend-inner-icon="mdi-magnify"
            variant="outlined"
            density="compact"
            hide-details
            clearable
          />
          <v-checkbox-btn
            v-if="verse_filter"
            v-model="filterNavigateOnly"
            :label="t('filter_navigate_only')"
            density="compact"
          />
        </div>
        <div class="bible-col__verses-list">
          <div v-show="loading_book || loading_verses" class="pa-3">
            <v-skeleton-loader type="list-item-two-line@3" />
          </div>
          <div v-show="!loading_book && !loading_verses" class="bible-verses-list">
            <div
              v-for="(verse, num) in filteredVerses"
              :id="`listVerse_${num}`"
              :key="num"
              class="bible-verse"
              :class="{ 'bible-verse--active': bible.verses.includes(+num) }"
              role="button"
              tabindex="0"
              @click="selVerse($event, num)"
              @keydown.enter.prevent="selVerse($event, num)"
            >
              <span class="bible-verse__num">{{ num }}</span>
              <span class="bible-verse__text" v-html="verse"></span>
            </div>
          </div>
        </div>
        <!-- Prévia da projeção (desktop; no mobile quase nunca há 2ª tela) -->
        <div v-if="!compact" class="bible-col__preview">
          <Screen :height="160" />
        </div>
      </div>

      <!-- Coluna Histórico -->
      <div v-if="!compact && show_history" class="bible-col bible-col--history">
        <div class="bible-history__title">{{ t("history") }}</div>
        <div class="bible-history__list">
          <div v-if="!history.length" class="bible-history__empty">
            {{ t("no_history") }}
          </div>
          <div
            v-for="(entry, idx) in history"
            :key="entry.opened_at"
            class="bible-history-item"
            :class="{ 'bible-history-item--selected': history_selected === idx }"
            :title="t('history_hint')"
            @click="history_selected = idx"
            @dblclick="loadHistoryEntry(entry)"
          >
            <div class="bible-history-item__ref">{{ entry.scriptural_reference }}</div>
            <div class="bible-history-item__text">{{ truncate(entry.text, 90) }}</div>
          </div>
        </div>
        <div class="bible-history__footer">
          <v-btn
            block
            size="small"
            variant="tonal"
            prepend-icon="mdi-delete-outline"
            :disabled="history_selected === null"
            @click="removeHistoryEntry()"
          >
            {{ t("delete_selected") }}
          </v-btn>
        </div>
      </div>
    </div>

    <!-- Busca rápida: começar a digitar abre (livro → capítulo → versículo) -->
    <BibleQuickNav
      v-model="quickNavOpen"
      :initial-buffer="quickNavBuffer"
      :books="books ?? []"
      :version-id="bible.id_bible_version"
      @select="goTo"
    />

    <template v-slot:footer>
      <div class="bible-footer">
        <v-btn
          v-if="!compact"
          variant="text"
          size="small"
          prepend-icon="mdi-keyboard-outline"
          class="bible-footer__quick"
          @click="openQuickNav('')"
        >
          {{ t("quicknav.button") }}
        </v-btn>
        <v-spacer />
        <v-btn
          variant="text"
          size="small"
          prepend-icon="mdi-eraser"
          :disabled="!hasSelection"
          v-shortkey="['del']"
          @shortkey="clean()"
          @click="clean()"
        >
          <span v-if="!super_compact">{{ t("clear_text") }}</span>
        </v-btn>
        <v-divider vertical class="mx-1" />
        <v-btn
          variant="text"
          size="small"
          prepend-icon="mdi-chevron-left"
          :disabled="!hasSelection"
          v-shortkey="['arrowleft']"
          @shortkey="prevVerse()"
          @click="prevVerse()"
        >
          {{ t("prev_verse") }}
        </v-btn>
        <v-btn
          variant="text"
          size="small"
          append-icon="mdi-chevron-right"
          :disabled="!hasSelection"
          v-shortkey="['arrowright']"
          @shortkey="nextVerse()"
          @click="nextVerse()"
        >
          {{ t("next_verse") }}
        </v-btn>
      </div>
    </template>
  </l-window>
</template>

<script>
import manifest from "../manifest.json";
import LWindow from "@/components/Window.vue";
import Screen from "../components/Screen.vue";
import LScreenBtn from "@/components/buttons/Screen.vue";
import LCustomizationTools from "@/components/CustomizationTools.vue";
import BibleQuickNav from "./components/BibleQuickNav.vue";
import {
  contrastOn,
  formatNumbersInterval,
  normalizeText,
  parseVerseNumbers,
  truncate,
} from "./bibleHelpers";

const HISTORY_MAX = 30;

export default {
  name: "BibleModule",
  components: {
    LWindow,
    Screen,
    LScreenBtn,
    LCustomizationTools,
    BibleQuickNav,
  },
  data: () => ({
    lang: null,
    loading: false,
    loading_book: false,
    loading_verses: false,
    width: 0,
    height: 0,
    bible: {
      id_bible_version: null,
      id_bible_book: null,
      version: null,
      book: null,
      chapter: null,
      verses: [],
    },
    select_bible: {
      id_bible_version: null,
      id_bible_book: null,
      version: null,
      book: null,
      chapter: null,
      verses: [],
      scriptural_reference: null,
      text: null,
    },
    versions: [],
    books: [],
    verses: [],
    last_verse: 1,
    last_bible_file: null,
    verse_filter: "",
    filterNavigateOnly: false,
    history_selected: null,
    quickNavOpen: false,
    quickNavBuffer: "",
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

    show() {
      return this.module.show;
    },
    hasSelection() {
      return !!this.select_bible?.verses?.length;
    },
    book() {
      return this.books.find((b) => b.id_bible_book == this.bible.id_bible_book);
    },
    version() {
      return this.versions.find(
        (b) => b.id_bible_version == this.bible.id_bible_version,
      );
    },
    chapters() {
      return this.book?.chapters;
    },
    versions_list() {
      return this.versions.map((version) => ({
        title: version.abbreviation + " - " + version.name,
        value: version.id_bible_version,
      }));
    },
    compact() {
      return this.$vuetify.display.width <= 750;
    },
    super_compact() {
      return this.$vuetify.display.width <= 400;
    },
    versesSummary() {
      return this.bible.verses.length
        ? formatNumbersInterval(this.bible.verses)
        : this.t("verses");
    },
    show_history: {
      get() {
        return this.$userdata.get(`modules.${this.module_id}.show_history`, true) !== false;
      },
      set(value) {
        this.$userdata.set(`modules.${this.module_id}.show_history`, value);
      },
    },
    history() {
      return this.$userdata.get(`modules.${this.module_id}.history`, []) || [];
    },
    filteredVerses() {
      if (!this.verses) return {};
      const term = (this.verse_filter || "").trim().toLowerCase();
      if (!term) return this.verses;

      const out = {};
      const nums = parseVerseNumbers(term);
      for (const [num, text] of Object.entries(this.verses)) {
        if (nums) {
          if (nums.has(parseInt(num, 10))) out[num] = text;
        } else if (
          String(text || "").replace(/<[^>]+>/g, "").toLowerCase().includes(term)
        ) {
          out[num] = text;
        }
      }
      return out;
    },
    filteredVerseNumbers() {
      return Object.keys(this.filteredVerses)
        .map(Number)
        .sort((a, b) => a - b);
    },
  },
  watch: {
    async show() {
      if (this.show && this.lang != this.$i18n.locale) {
        this.versions = [];
        this.books = [];
        this.verses = [];
        this.bible = {
          id_bible_version: null,
          id_bible_book: null,
          version: null,
          book: null,
          chapter: null,
          verses: [],
        };
        this.select_bible = Object.assign({}, this.bible);
        await this.loadData();
      }
    },
    async "bible.id_bible_book"(value, old) {
      // Campo de livro apagado: volta para o livro anterior em vez de quebrar.
      if (!value) {
        if (old) this.bible.id_bible_book = old;
        return;
      }
      await this.selBook();
    },
    async "bible.chapter"() {
      this.verse_filter = "";
      await this.selChapter();
    },
    async "bible.id_bible_version"() {
      await this.selVersion();
    },
    select_bible() {
      this.send("scriptural_reference", this.select_bible.scriptural_reference);
      this.send("text", this.select_bible.text);
    },
  },
  methods: {
    /* METHODS OBRIGATÓRIOS - INÍCIO */
    /* NÃO MODIFICAR */
    t(text) {
      return this.$t(`modules.${this.module_id}.${text}`);
    },
    /* METHODS OBRIGATÓRIOS - FIM */
    truncate,
    // Busca de livro com ou sem acento ("genesis" acha "Gênesis"), também
    // pela abreviação ("gn") e pelas palavras-chave do livro.
    bookFilter(value, query, item) {
      const q = normalizeText(query);
      if (!q) return true;
      const book = item?.raw || {};
      // "I Samuel" também como "1 Samuel" (o usuário costuma digitar o número).
      const arabic = normalizeText(book.name)
        .replace(/^iii /, "3 ")
        .replace(/^ii /, "2 ")
        .replace(/^i /, "1 ");
      return [book.name, arabic, book.abbreviation, book.keywords].some((text) => {
        const t = normalizeText(text);
        return t.includes(q) || t.replace(/ /g, "").includes(q.replace(/ /g, ""));
      });
    },
    send(param, value) {
      this.$appdata.set(`modules.${this.module_id}.data.${param}`, value);
    },
    cardColors(color) {
      return {
        "--bible-card-color": color || "rgb(var(--v-theme-primary))",
        "--bible-card-fg": contrastOn(color),
      };
    },
    scrollTo(id) {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
    async loadData() {
      this.loading = true;

      if (this.books.length <= 0) {
        this.loading_book = true;
        this.books = await this.$database.get(`${this.$i18n.locale}_bible_book`);
        if (!this.bible.id_bible_book) {
          await this.selBook(this.books[0].id_bible_book);
        }
        this.loading_book = false;
      }

      if (this.versions.length <= 0) {
        this.versions = await this.$database.get(`${this.$i18n.locale}_bible_version`);
        if (!this.bible.id_bible_version) {
          await this.selVersion(this.versions[0].id_bible_version);
        }
      }

      const bible_file = `bible_${this.bible.id_bible_version}_${this.bible.id_bible_book}_${this.bible.chapter}`;
      if (bible_file != this.last_bible_file) {
        this.loading_verses = true;
        this.verses = {};
        this.verses = await this.$database.get(bible_file);
        this.last_bible_file = bible_file;
        this.loading_verses = false;
      }

      if (
        this.select_bible.id_bible_book == this.bible.id_bible_book &&
        this.select_bible.chapter == this.bible.chapter &&
        this.select_bible.id_bible_version == this.bible.id_bible_version
      ) {
        this.bible.verses = this.select_bible.verses;
      }

      this.lang = this.$i18n.locale;
      this.loading = false;
    },
    resize(data) {
      this.width = data.container_width;
      this.height = data.container_height;
    },

    async selVersion(id_bible_version) {
      if (id_bible_version) {
        this.bible.id_bible_version = id_bible_version;
      }
      this.bible.version = this.version?.abbreviation;
      this.bible.verses = [];
      this.last_verse = 1;
      await this.loadData();
    },
    async selBook(id_bible_book) {
      if (id_bible_book) {
        this.bible.id_bible_book = id_bible_book;
      }
      if (!this.book) return;
      this.bible.book = this.book.name;
      this.bible.verses = [];
      this.last_verse = 1;
      if (!this.bible.chapter) {
        this.selChapter(1);
      } else if (this.bible.chapter > this.book.chapters) {
        this.selChapter(this.book.chapters);
      } else {
        await this.loadData();
      }
      this.scrollTo(`listBook_${id_bible_book}`);
    },
    async selChapter(chapter) {
      if (chapter) {
        this.bible.chapter = chapter;
      }
      this.bible.verses = [];
      this.last_verse = 1;
      await this.loadData();
      this.scrollTo(`listChapter_${chapter}`);
    },
    async selVerse(event, num) {
      if (event) {
        try {
          event.preventDefault();
        } catch {
          null;
        }
      }

      num = parseInt(num);
      if (isNaN(num) || !this.verses?.[num]) {
        return;
      }

      if (event?.ctrlKey || event?.metaKey) {
        const index = this.bible.verses.indexOf(num);
        if (index === -1) {
          this.bible.verses.push(num);
        } else {
          this.bible.verses.splice(index, 1);
        }
      } else if (event?.shiftKey) {
        const start = Math.min(num, this.last_verse);
        const end = Math.max(num, this.last_verse);
        for (let i = start; i <= end; i++) {
          if (!this.bible.verses.includes(i)) {
            this.bible.verses.push(i);
          }
        }
      } else {
        // Clicar de novo no mesmo versículo não faz nada (use "Limpar Texto").
        if (this.bible.verses.length == 1 && this.bible.verses[0] == num) {
          return;
        }
        this.bible.verses = [num];
      }

      this.last_verse = num;
      this.bible.verses.sort((a, b) => a - b);
      this.publishSelection();
    },
    publishSelection() {
      this.select_bible = Object.assign({}, this.bible, {
        verses: [...this.bible.verses],
      });
      this.select_bible.scriptural_reference = this.scripturalReference(this.select_bible);
      this.select_bible.text = this.getSelectedVerses(this.select_bible.verses);
      this.pushHistory(this.select_bible);
      this.scrollTo(`listVerse_${this.last_verse}`);
    },
    // Mobile: marcar/desmarcar versículo pela lista de checkboxes.
    toggleVerse(num) {
      this.selVerse({ ctrlKey: true }, num);
      if (!this.bible.verses.length) this.clean();
    },

    /* ---------- Histórico ---------- */
    pushHistory(data) {
      if (!data?.scriptural_reference || !data?.text) return;
      const entry = {
        id_bible_version: data.id_bible_version,
        id_bible_book: data.id_bible_book,
        version: data.version,
        book: data.book,
        chapter: data.chapter,
        verses: [...(data.verses || [])],
        scriptural_reference: data.scriptural_reference,
        text: data.text,
        opened_at: Date.now(),
      };
      const list = this.history.filter(
        (h) => h.scriptural_reference !== entry.scriptural_reference,
      );
      list.unshift(entry);
      this.$userdata.set(`modules.${this.module_id}.history`, list.slice(0, HISTORY_MAX));
      this.history_selected = null;
    },
    async loadHistoryEntry(entry) {
      if (!entry) return;
      if (entry.id_bible_version && entry.id_bible_version != this.bible.id_bible_version) {
        await this.selVersion(entry.id_bible_version);
      }
      await this.goTo({
        book: this.books.find((b) => b.id_bible_book == entry.id_bible_book),
        chapter: entry.chapter,
        verses: entry.verses,
      });
    },
    removeHistoryEntry() {
      if (this.history_selected === null) return;
      const list = [...this.history];
      list.splice(this.history_selected, 1);
      this.$userdata.set(`modules.${this.module_id}.history`, list);
      this.history_selected = null;
    },

    /* ---------- Ir para referência (busca rápida / histórico) ---------- */
    async goTo({ book, chapter, verse, verses }) {
      if (!book) return;
      if (book.id_bible_book != this.bible.id_bible_book) {
        await this.selBook(book.id_bible_book);
      }
      if (chapter != this.bible.chapter) {
        await this.selChapter(chapter);
      }
      const list = (verses || [verse]).filter((n) => this.verses?.[n]);
      if (!list.length) return;
      this.bible.verses = [...list].sort((a, b) => a - b);
      this.last_verse = this.bible.verses[this.bible.verses.length - 1];
      this.publishSelection();
    },
    openQuickNav(initial) {
      this.quickNavBuffer = initial || "";
      this.quickNavOpen = true;
    },
    // Começar a digitar (letra) com a Bíblia aberta abre a busca rápida.
    onGlobalKeydown(e) {
      if (!this.show || this.quickNavOpen || this.compact) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 || !/[a-z0-9]/i.test(e.key)) return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], .v-overlay--active .v-list',
        )
      )
        return;
      // Música tocando por cima: o teclado é dela.
      if (this.$appdata.get("modules.media.show")) return;
      e.preventDefault();
      this.openQuickNav(e.key.toLowerCase());
    },

    async prevVerse() {
      if (this.select_bible?.id_bible_version) {
        await this.selVersion(this.select_bible.id_bible_version);
      }
      if (this.select_bible?.id_bible_book) {
        await this.selBook(this.select_bible.id_bible_book);
      }
      if (this.select_bible?.chapter) {
        await this.selChapter(this.select_bible.chapter);
      }
      if (!this.select_bible?.verses?.length) return;

      const current = Math.min(...this.select_bible.verses.filter((n) => n > 0));
      if (this.filterNavigateOnly && this.verse_filter?.trim() && this.filteredVerseNumbers.length) {
        const idx = this.filteredVerseNumbers.indexOf(current);
        if (idx > 0) this.selVerse(null, this.filteredVerseNumbers[idx - 1]);
        return;
      }

      let verse = current;
      if (verse > 1) {
        verse--;
      } else if (this.select_bible.chapter > 1) {
        await this.selChapter(this.select_bible.chapter - 1);
        verse = Math.max(...Object.keys(this.verses).map(Number));
      } else {
        const bookIndex = this.books.findIndex((b) => b.id_bible_book == this.bible.id_bible_book);
        const book = bookIndex > 0 ? this.books[bookIndex - 1] : this.books[this.books.length - 1];
        await this.selBook(book.id_bible_book);
        await this.selChapter(book.chapters);
        verse = Math.max(...Object.keys(this.verses).map(Number));
      }
      this.selVerse(null, verse);
    },
    async nextVerse() {
      if (this.select_bible?.id_bible_version) {
        await this.selVersion(this.select_bible.id_bible_version);
      }
      if (this.select_bible?.id_bible_book) {
        await this.selBook(this.select_bible.id_bible_book);
      }
      if (this.select_bible?.chapter) {
        await this.selChapter(this.select_bible.chapter);
      }
      if (!this.select_bible?.verses?.length) return;

      const current = Math.max(...this.select_bible.verses);
      if (this.filterNavigateOnly && this.verse_filter?.trim() && this.filteredVerseNumbers.length) {
        const idx = this.filteredVerseNumbers.indexOf(current);
        if (idx >= 0 && idx < this.filteredVerseNumbers.length - 1) {
          this.selVerse(null, this.filteredVerseNumbers[idx + 1]);
        }
        return;
      }

      let verse = current;
      const max_verse = Math.max(...Object.keys(this.verses).map(Number));
      const max_chapter = this.book.chapters;
      if (verse < max_verse) {
        verse++;
      } else if (this.select_bible.chapter < max_chapter) {
        await this.selChapter(this.select_bible.chapter + 1);
        verse = 1;
      } else {
        const bookIndex = this.books.findIndex((b) => b.id_bible_book == this.bible.id_bible_book);
        const book = bookIndex < this.books.length - 1 ? this.books[bookIndex + 1] : this.books[0];
        await this.selBook(book.id_bible_book);
        await this.selChapter(1);
        verse = 1;
      }
      this.selVerse(null, verse);
    },
    chaptersList() {
      if (!this.chapters) return [];
      return Array.from({ length: this.chapters }, (_, index) => ({
        id: index + 1,
        value: index + 1,
      }));
    },
    versesList() {
      if (!this?.verses) return [];
      return Object.keys(this.verses).map((verse) => ({ id: +verse, value: +verse }));
    },
    numbersInterval(numbers) {
      return formatNumbersInterval(numbers);
    },
    scripturalReference(data) {
      const verses_interval = this.numbersInterval(data.verses);
      if (!data.book || !data.version) return "";
      return (
        data.book +
        " " +
        data.chapter +
        (verses_interval ? `:${verses_interval}` : "") +
        (data.version ? ` (${data.version})` : "")
      ).trim();
    },

    getSelectedVerses(keys) {
      keys.sort((a, b) => a - b);
      let result = "";
      let previousKey = null;
      keys.forEach((key) => {
        if (previousKey !== null && key - previousKey > 1) {
          result += " [...] ";
        } else if (result) {
          result += " ";
        }
        result += this.verses[key];
        previousKey = key;
      });
      return result;
    },
    clean() {
      this.bible.verses = [];
      this.select_bible = {
        id_bible_version: null,
        id_bible_book: null,
        version: null,
        book: null,
        chapter: null,
        verses: [],
        scriptural_reference: null,
        text: null,
      };
    },
    close() {
      this.$popup.exit();
      this.clean();
    },
  },
  async mounted() {
    window.addEventListener("keydown", this.onGlobalKeydown);
    await this.loadData();
  },
  unmounted() {
    window.removeEventListener("keydown", this.onGlobalKeydown);
  },
};
</script>

<style scoped>
/* ---------- Cabeçalho ---------- */
.bible-header {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 0.875rem;
  white-space: normal;
}
.bible-header__version {
  flex: 1 1 280px;
  min-width: 0;
}
.bible-header__history {
  flex: 0 0 auto;
}
.bible-compact-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
  font-size: 0.875rem;
  white-space: normal;
}
.bible-compact-fields__row {
  display: flex;
  gap: 8px;
}
.bible-compact-fields__row > * {
  flex: 1 1 0;
  min-width: 0;
}
.bible-verses-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-radius: 4px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.38);
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.bible-verses-trigger:hover {
  border-color: rgb(var(--v-theme-primary));
}
.bible-verses-trigger__text {
  flex: 1;
  min-width: 0;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bible-verses-options {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  padding: 8px;
  max-height: 280px;
  overflow-y: auto;
}

/* ---------- Layout em colunas ---------- */
.bible-layout {
  display: flex;
  width: 100%;
  min-height: 0;
  gap: 1px;
  background: rgba(var(--v-theme-on-surface), 0.12);
}
.bible-layout--compact {
  flex-direction: column;
}
.bible-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: rgb(var(--v-theme-surface));
  overflow: hidden;
}
.bible-col--books {
  flex: 1.4 1 0;
}
.bible-col--chapters {
  flex: 0.6 1 0;
}
.bible-col--verses {
  flex: 1.5 1 0;
}
.bible-layout--compact .bible-col--verses {
  flex: 1 1 auto;
}
.bible-col--history {
  flex: 0 0 260px;
}
.bible-col__search {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 8px 6px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}
.bible-col__grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  justify-content: center;
  padding: 4px;
}

/* ---------- Cartões de livro e capítulo (cor vem do banco) ---------- */
.bible-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  margin: 4px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
  overflow: hidden;
  transition: box-shadow 0.15s ease, transform 0.15s ease;
}
.bible-card:hover {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
}
.bible-card:focus-visible {
  outline: 2px solid var(--bible-card-color);
  outline-offset: 2px;
}
.bible-card.is-tonal {
  background: color-mix(in srgb, var(--bible-card-color) 14%, transparent);
  color: var(--bible-card-color);
}
.bible-card.is-filled {
  background: var(--bible-card-color);
  color: var(--bible-card-fg);
  box-shadow: 0 3px 10px color-mix(in srgb, var(--bible-card-color) 45%, transparent);
}
.bible-card--book {
  width: 100px;
  height: 80px;
}
.bible-card__abbr {
  flex: 1;
  display: flex;
  align-items: center;
  font-size: 2.125rem;
  line-height: 2.5rem;
}
.bible-card__name {
  width: 100%;
  padding: 0 4px 4px;
  font-size: 0.78rem;
  line-height: 1.4;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bible-card--chapter {
  width: 40px;
  height: 40px;
  font-size: 16px;
}

/* ---------- Versículos ---------- */
.bible-col__verses-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 8px;
}
.bible-verses-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 2px 12px;
}
.bible-verse {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 2px solid transparent;
  background: rgba(0, 0, 0, 0.78);
  color: #f1f1f1;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}
.bible-verse:hover {
  background: rgba(0, 0, 0, 0.92);
}
.bible-verse:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}
.bible-verse--active {
  background: rgb(var(--v-theme-primary)) !important;
  border-color: rgba(255, 255, 255, 0.5);
  color: #fff;
}
.bible-verse__num {
  min-width: 28px;
  margin-top: 2px;
  flex-shrink: 0;
  font-family: Georgia, "Times New Roman", serif;
  font-size: 28px;
  font-weight: 700;
  line-height: 1;
  text-align: right;
}
.bible-verse__text {
  flex: 1;
  font-size: 14px;
  line-height: 1.5;
  word-break: break-word;
}
.bible-layout--compact .bible-verse__text {
  font-size: 15px;
}
.bible-col__preview {
  flex-shrink: 0;
  padding: 4px;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  background: rgba(0, 0, 0, 0.05);
}

/* ---------- Histórico ---------- */
.bible-history__title {
  flex-shrink: 0;
  padding: 10px 14px;
  font-size: 13px;
  font-weight: 600;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}
.bible-history__list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 4px;
  background: rgba(0, 0, 0, 0.85);
}
.bible-history__empty {
  padding: 16px;
  text-align: center;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
}
.bible-history-item {
  margin: 2px 0;
  padding: 8px 10px;
  border-radius: 6px;
  color: rgba(255, 255, 255, 0.85);
  cursor: pointer;
  user-select: none;
  transition: background-color 0.2s ease;
}
.bible-history-item:hover {
  background: rgba(255, 255, 255, 0.08);
}
.bible-history-item--selected {
  background: rgba(var(--v-theme-primary), 0.6) !important;
  color: #fff;
}
.bible-history-item__ref {
  margin-bottom: 2px;
  font-size: 12px;
  font-weight: 600;
}
.bible-history-item__text {
  font-size: 11px;
  line-height: 1.3;
  opacity: 0.78;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.bible-history__footer {
  flex-shrink: 0;
  padding: 8px;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}

/* ---------- Rodapé ---------- */
.bible-footer {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 2px;
}
.bible-footer__quick {
  opacity: 0.75;
}
</style>
