<template>
  <v-dialog v-model="show" max-width="940" scrollable persistent>
    <v-card>
      <v-card-title class="d-flex align-center">
        {{ item ? t("dialog.edit_title") : t("dialog.add_title") }}
        <v-spacer />
        <v-btn icon="mdi-close" variant="text" size="small" @click="close" />
      </v-card-title>

      <v-card-text>
        <!-- Tipo -->
        <div class="lit-types mb-4">
          <button
            v-for="opt in types"
            :key="opt.value"
            type="button"
            class="lit-type"
            :class="{ 'lit-type--active': kind == opt.value }"
            :disabled="!!item && (opt.value == 'block') != (kind == 'block')"
            @click="setKind(opt.value)"
          >
            <span class="lit-type__icon"><v-icon :icon="opt.icon" size="20" /></span>
            <span class="lit-type__label">{{ t(`types.${opt.value}`) }}</span>
          </button>
        </div>

        <!-- Conteúdo -->
        <SongPicker v-if="kind == 'song'" v-model="payload" />
        <BiblePicker v-else-if="kind == 'bible'" v-model="payload" />
        <MediaLinkPicker v-else-if="kind == 'link'" type="link" v-model="payload" />
        <MediaLinkPicker v-else-if="kind == 'media'" type="media" v-model="payload" />
        <SermonPicker v-else-if="kind == 'sermon'" v-model="payload" />
        <v-textarea
          v-else-if="kind == 'note'"
          v-model="noteText"
          :label="t('inputs.annotation')"
          :placeholder="t('inputs.annotation_placeholder')"
          variant="outlined"
          rows="3"
          auto-grow
        />
        <v-alert v-else-if="kind == 'block'" type="info" variant="tonal" density="compact" class="mb-2">
          {{ t("inputs.block_hint") }}
        </v-alert>

        <!-- Campos comuns -->
        <v-text-field
          v-model="title"
          :label="kind == 'block' ? t('inputs.block_name') : t('inputs.item_name')"
          :placeholder="kind == 'block' ? t('inputs.block_placeholder') : t('inputs.item_name_placeholder')"
          variant="outlined"
          density="compact"
          class="mt-3"
        />

        <div class="lit-fields">
          <v-text-field
            v-if="kind != 'block'"
            v-model.number="duration"
            type="number"
            min="0"
            :label="t('inputs.duration_min')"
            prepend-inner-icon="mdi-timer-outline"
            variant="outlined"
            density="compact"
            class="lit-fields__duration"
          />
          <v-text-field
            v-model="time"
            type="time"
            :label="t('inputs.time')"
            :hint="kind == 'block' ? t('inputs.block_time_hint') : t('inputs.time_hint')"
            persistent-hint
            prepend-inner-icon="mdi-clock-outline"
            variant="outlined"
            density="compact"
            class="lit-fields__time"
          />
          <div class="lit-fields__color">
            <div class="lit-fields__label">{{ t("inputs.color") }}</div>
            <div class="lit-colors">
              <button
                v-for="c in colors"
                :key="c"
                type="button"
                class="lit-color"
                :class="{ 'lit-color--active': color == c }"
                :style="{ background: c }"
                :aria-label="c"
                @click="color = c"
              >
                <v-icon v-if="color == c" icon="mdi-check" size="14" color="white" />
              </button>
            </div>
          </div>
        </div>

        <v-textarea
          v-if="kind != 'block' && kind != 'note'"
          v-model="notes"
          :label="t('inputs.private_notes')"
          :hint="t('inputs.private_notes_hint')"
          persistent-hint
          density="compact"
          variant="outlined"
          rows="2"
          auto-grow
          prepend-inner-icon="mdi-note-text-outline"
          class="mt-4"
        />
      </v-card-text>

      <v-card-actions>
        <v-btn
          v-if="item"
          color="error"
          variant="text"
          prepend-icon="mdi-delete-outline"
          @click="$emit('remove', item)"
        >
          {{ t("actions.delete") }}
        </v-btn>
        <v-spacer />
        <v-btn @click="close">{{ t("actions.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" :disabled="!canSave" @click="save">
          {{ t("actions.save") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import SongPicker from "./SongPicker.vue";
import BiblePicker from "./BiblePicker.vue";
import MediaLinkPicker from "./MediaLinkPicker.vue";
import SermonPicker from "./SermonPicker.vue";
import { COLORS, DEFAULT_COLOR } from "@/helpers/Liturgy";

export const ITEM_TYPES = [
  { value: "song", icon: "mdi-music-note" },
  { value: "bible", icon: "mdi-book-cross" },
  { value: "note", icon: "mdi-note-text-outline" },
  { value: "link", icon: "mdi-link-variant" },
  { value: "media", icon: "mdi-image-multiple" },
  { value: "sermon", icon: "mdi-podium" },
  { value: "block", icon: "mdi-view-agenda-outline" },
];

export default {
  name: "LiturgyItemDialog",
  components: { SongPicker, BiblePicker, MediaLinkPicker, SermonPicker },
  props: {
    modelValue: Boolean,
    item: Object,
    // Tipo inicial ao criar (ex: "block" pelo botão "Novo bloco").
    initialKind: { type: String, default: "song" },
  },
  emits: ["update:modelValue", "save", "remove"],
  data: () => ({
    colors: COLORS,
    types: ITEM_TYPES,
    kind: "song",
    payload: null,
    title: "",
    autoTitle: "",
    titleTouched: false,
    noteText: "",
    notes: "",
    color: DEFAULT_COLOR,
    duration: 5,
    time: "",
  }),
  computed: {
    show: {
      get() {
        return this.modelValue;
      },
      set(value) {
        this.$emit("update:modelValue", value);
      },
    },
    canSave() {
      if (this.kind == "block") return !!this.title.trim();
      if (this.kind == "note") return !!(this.title.trim() || this.noteText.trim());
      return !!this.payload;
    },
  },
  watch: {
    show(open) {
      if (!open) return;
      const it = this.item;
      this.kind = it?.kind || this.initialKind;
      this.payload = it && it.kind != "note" && it.kind != "block" ? it.payload : null;
      this.noteText = it?.kind == "note" ? it.payload?.text || "" : "";
      this.title = it?.title || "";
      this.titleTouched = !!it;
      this.notes = it?.notes || "";
      this.color = it?.color || DEFAULT_COLOR;
      this.duration = it?.duration ?? 5;
      this.time = it?.time || "";
    },
    title(value, old) {
      if (this.show && old !== undefined && value !== this.autoTitle) this.titleTouched = true;
    },
    payload(value) {
      // Preenche nome e duração a partir do conteúdo escolhido.
      if (!value) return;
      if (!this.titleTouched || !this.title) {
        this.autoTitle = value.title || "";
        this.title = this.autoTitle;
      }
      if (this.kind == "song" && value.duration && !this.item) {
        this.duration = Math.max(1, Math.ceil(this.$datetime.toNumber(value.duration) / 60));
      }
    },
  },
  methods: {
    t(text) {
      return this.$t(`modules.liturgy.${text}`);
    },
    setKind(kind) {
      if (kind == this.kind) return;
      this.kind = kind;
      this.payload = null;
      if (!this.titleTouched) this.title = "";
    },
    close() {
      this.show = false;
    },
    save() {
      if (!this.canSave) return;
      let payload = this.payload;
      let subtitle = payload?.subtitle || "";
      if (this.kind == "note") {
        payload = { text: this.noteText };
        subtitle = this.noteText;
      }
      if (this.kind == "block") payload = {};
      this.$emit("save", {
        kind: this.kind,
        payload,
        title: this.title.trim() || payload?.title || this.t(`types.${this.kind}`),
        subtitle,
        notes: this.kind == "block" || this.kind == "note" ? "" : this.notes,
        color: this.color,
        duration: this.kind == "block" ? 0 : Number(this.duration) || 0,
        time: this.time || "",
      });
      this.show = false;
    },
  },
};
</script>

<style scoped>
/* Tipos: 7 numa linha no desktop, ícone em círculo + legenda sem quebra. */
.lit-types {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 8px;
}
.lit-type {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 12px 6px 10px;
  border-radius: 12px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  background: rgb(var(--v-theme-surface));
  color: rgba(var(--v-theme-on-surface), 0.75);
  font: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease,
    box-shadow 0.15s ease;
}
.lit-type__icon {
  width: 38px;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
  transition: background-color 0.15s ease, color 0.15s ease;
}
.lit-type__label {
  max-width: 100%;
  font-size: 0.78rem;
  font-weight: 500;
  line-height: 1.2;
  letter-spacing: 0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lit-type:hover:not(:disabled) {
  border-color: rgba(var(--v-theme-primary), 0.4);
  background: rgba(var(--v-theme-primary), 0.04);
}
.lit-type:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}
.lit-type--active {
  color: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.06);
  box-shadow: 0 2px 8px rgba(var(--v-theme-primary), 0.18);
}
.lit-type--active .lit-type__icon {
  color: #fff;
  background: rgb(var(--v-theme-primary));
}
.lit-type--active .lit-type__label {
  font-weight: 700;
}
.lit-type:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

/* Duração, horário e cor na mesma linha */
.lit-fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 12px 16px;
}
.lit-fields__duration {
  flex: 0 0 170px;
}
.lit-fields__time {
  flex: 0 0 240px;
}
.lit-fields__color {
  flex: 1 1 260px;
}
.lit-fields__label {
  margin-bottom: 6px;
  font-size: 0.75rem;
  opacity: 0.7;
}
.lit-colors {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.lit-color {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}
.lit-color--active {
  border-color: rgba(var(--v-theme-on-surface), 0.6);
  transform: scale(1.1);
}

/* Telas menores: tipos em 4 colunas (mobile) */
@media (max-width: 760px) {
  .lit-types {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  }
  .lit-type {
    gap: 6px;
    padding: 10px 4px 8px;
  }
  .lit-type__icon {
    width: 32px;
    height: 32px;
  }
  /* Legenda em até 2 linhas em vez de cortar ("Link Externo", "Mídia Local"). */
  .lit-type__label {
    font-size: 0.72rem;
    white-space: normal;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .lit-fields__duration,
  .lit-fields__time {
    flex: 1 1 140px;
  }
}
</style>
