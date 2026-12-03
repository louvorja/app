<template>
  <v-dialog
    v-model="model"
    max-width="460"
    scrim="black"
    content-class="lj-quicknav-dialog"
    @after-enter="focusInput"
  >
    <div class="quicknav-card" @mousedown.prevent="focusInput">
      <!-- Input invisível: recebe o teclado (inclusive o virtual do celular) -->
      <input
        ref="input"
        class="quicknav-hidden-input"
        type="text"
        inputmode="text"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        :aria-label="t('quicknav.title')"
        @keydown="onKeydown"
      />

      <div class="quicknav-steps">
        <template v-for="(label, i) in steps" :key="i">
          <div v-if="i" class="quicknav-arrow">→</div>
          <div class="quicknav-step" :class="{ current: step === i, done: step > i }">
            <span class="quicknav-step-num">{{ i + 1 }}</span>
            <span>{{ label }}</span>
          </div>
        </template>
      </div>

      <div class="quicknav-hint">{{ hint }}</div>
      <div class="quicknav-buffer">
        <span>{{ buffer || "—" }}</span><span class="quicknav-cursor">|</span>
      </div>
      <div class="quicknav-preview">{{ feedback || " " }}</div>
      <div class="quicknav-footer" v-html="footer" />

      <button type="button" class="quicknav-close" :aria-label="t('quicknav.close')" @click="model = false">
        <v-icon icon="mdi-close" size="18" />
      </button>
    </div>
  </v-dialog>
</template>

<script>
function normalize(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export default {
  name: "BibleQuickNav",
  props: {
    modelValue: { type: Boolean, default: false },
    initialBuffer: { type: String, default: "" },
    books: { type: Array, default: () => [] },
    versionId: { type: [Number, String], default: null },
  },
  emits: ["update:modelValue", "select"],
  data: () => ({
    step: 0, // 0 = livro, 1 = capítulo, 2 = versículo
    buffer: "",
    feedback: "",
    book: null,
    chapter: 0,
    verses: {},
  }),
  computed: {
    model: {
      get() {
        return this.modelValue;
      },
      set(value) {
        this.$emit("update:modelValue", value);
      },
    },
    steps() {
      return [this.t("quicknav.step_book"), this.t("quicknav.step_chapter"), this.t("quicknav.step_verse")];
    },
    hint() {
      return this.t(["quicknav.hint_book", "quicknav.hint_chapter", "quicknav.hint_verse"][this.step]);
    },
    footer() {
      return this.t(["quicknav.foot_book", "quicknav.foot_chapter", "quicknav.foot_verse"][this.step]);
    },
    maxVerse() {
      const keys = Object.keys(this.verses).map(Number);
      return keys.length ? Math.max(...keys) : 0;
    },
  },
  watch: {
    modelValue(open) {
      if (!open) return;
      this.reset();
      for (const ch of this.initialBuffer) this.typeBook(ch);
    },
  },
  methods: {
    t(key) {
      return this.$t(`modules.bible.${key}`);
    },
    focusInput() {
      this.$nextTick(() => this.$refs.input?.focus());
    },
    reset() {
      this.step = 0;
      this.buffer = "";
      this.feedback = "";
      this.book = null;
      this.chapter = 0;
      this.verses = {};
    },

    /* ---------- Passo 1: livro ---------- */
    searchBooks(text) {
      const n = normalize(text);
      if (!n) return [];
      const raw = String(text).toLowerCase();
      return this.books
        .map((b) => {
          const abbr = normalize(b.abbreviation);
          const name = normalize(b.name);
          let score = Infinity;
          // Idêntico com acento primeiro: "jo" = João, "jó" = Jó.
          if (String(b.abbreviation || "").toLowerCase() === raw) score = -1;
          else if (abbr === n) score = 0;
          else if (name === n) score = 1;
          else if (abbr.startsWith(n)) score = 2;
          else if (name.startsWith(n)) score = 3;
          return { b, score };
        })
        .filter((x) => x.score < Infinity)
        .sort((a, b) => a.score - b.score)
        .map((x) => x.b);
    },
    typeBook(ch) {
      // Livros que começam com número: "1co", "2rs"
      if (!/^[\p{L}0-9]$/u.test(ch)) return;
      if (/\d/.test(ch) && this.buffer.length > 0) return;
      this.buffer += ch.toLowerCase();
      this.checkBook();
    },
    checkBook() {
      if (!this.buffer) {
        this.feedback = "";
        return;
      }
      const matches = this.searchBooks(this.buffer);
      if (!matches.length) {
        this.feedback = "—";
      } else if (matches.length === 1) {
        this.commitBook(matches[0]);
      } else {
        this.feedback =
          matches.slice(0, 4).map((b) => b.abbreviation || b.name).join(", ") +
          (matches.length > 4 ? " …" : "");
      }
    },
    commitBook(book) {
      this.book = book;
      this.step = 1;
      this.buffer = "";
      this.feedback = `${book.name} → ${this.t("chapter_short")} `;
    },

    /* ---------- Passo 2: capítulo ---------- */
    async commitChapter(chapter) {
      this.chapter = chapter;
      this.step = 2;
      this.buffer = "";
      this.feedback = `${this.book.name} ${chapter}:`;
      this.verses = {};
      const file = `bible_${this.versionId}_${this.book.id_bible_book}_${chapter}`;
      this.verses = (await this.$database.get(file)) || {};
    },

    /* ---------- Passo 3: versículo ---------- */
    commitVerse() {
      const verse = parseInt(this.buffer, 10);
      if (!verse || !this.verses[verse]) return;
      this.$emit("select", { book: this.book, chapter: this.chapter, verse });
      this.model = false;
    },

    onKeydown(e) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key;

      if (key === "Escape") {
        this.model = false;
        return;
      }
      if (key === "Tab") return;
      e.preventDefault();
      e.stopPropagation();

      if (this.step === 0) {
        if (key === "Backspace") {
          this.buffer = this.buffer.slice(0, -1);
          this.checkBook();
        } else if (key === "Enter" || key === " ") {
          const matches = this.searchBooks(this.buffer);
          if (matches.length) this.commitBook(matches[0]);
        } else if (key.length === 1) {
          this.typeBook(key);
        }
        return;
      }

      if (this.step === 1) {
        const max = this.book?.chapters || 0;
        if (/^[0-9]$/.test(key)) {
          const val = parseInt(this.buffer + key, 10);
          if (val < 1 || val > max) return;
          this.buffer += key;
          // Não há capítulo com mais um dígito: avança sozinho.
          if (val * 10 > max) this.commitChapter(val);
        } else if (key === "Backspace") {
          if (this.buffer) {
            this.buffer = this.buffer.slice(0, -1);
          } else {
            this.reset();
          }
        } else if ([" ", ".", ":", "Enter"].includes(key) && this.buffer) {
          this.commitChapter(parseInt(this.buffer, 10));
        }
        return;
      }

      if (this.step === 2) {
        if (/^[0-9]$/.test(key)) {
          const val = parseInt(this.buffer + key, 10);
          if (this.maxVerse && val > this.maxVerse) return;
          this.buffer += key;
          const text = this.verses[val];
          this.feedback = `${this.book.name} ${this.chapter}:${val}${
            text ? " — " + String(text).replace(/<[^>]*>/g, "").slice(0, 60) + "…" : ""
          }`;
        } else if (key === "Backspace") {
          if (this.buffer) {
            this.buffer = this.buffer.slice(0, -1);
          } else {
            this.step = 1;
            this.buffer = String(this.chapter);
            this.feedback = `${this.book.name} → ${this.t("chapter_short")} `;
          }
        } else if (key === "Enter") {
          this.commitVerse();
        }
      }
    },
  },
};
</script>

<style scoped>
.quicknav-card {
  position: relative;
  padding: 22px 24px 18px;
  border-radius: 18px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
  text-align: center;
  cursor: text;
}
.quicknav-hidden-input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.quicknav-steps {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-bottom: 18px;
  font-size: 0.8rem;
}
.quicknav-step {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px 4px 4px;
  border-radius: 999px;
  opacity: 0.5;
}
.quicknav-step.current {
  opacity: 1;
  font-weight: 700;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}
.quicknav-step.done {
  opacity: 0.85;
}
.quicknav-step-num {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-size: 0.75rem;
  font-weight: 700;
  color: #fff;
  background: rgba(var(--v-theme-on-surface), 0.35);
}
.quicknav-step.current .quicknav-step-num {
  background: rgb(var(--v-theme-primary));
}
.quicknav-arrow {
  opacity: 0.35;
}
.quicknav-hint {
  font-size: 0.85rem;
  opacity: 0.7;
}
.quicknav-buffer {
  margin: 6px 0 2px;
  font-size: 2.6rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  min-height: 3.2rem;
}
.quicknav-cursor {
  margin-left: 2px;
  font-weight: 300;
  color: rgb(var(--v-theme-primary));
  animation: quicknav-blink 1s steps(1) infinite;
}
@keyframes quicknav-blink {
  50% {
    opacity: 0;
  }
}
.quicknav-preview {
  min-height: 1.4rem;
  font-size: 0.95rem;
  font-weight: 600;
  color: rgb(var(--v-theme-primary));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.quicknav-footer {
  margin-top: 14px;
  font-size: 0.75rem;
  opacity: 0.6;
}
.quicknav-footer :deep(kbd) {
  padding: 1px 6px;
  border-radius: 4px;
  font-family: inherit;
  font-size: 0.72rem;
  background: rgba(var(--v-theme-on-surface), 0.1);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.2);
}
.quicknav-close {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: none;
  color: inherit;
  opacity: 0.6;
  cursor: pointer;
}
.quicknav-close:hover {
  opacity: 1;
  background: rgba(var(--v-theme-on-surface), 0.08);
}
</style>
