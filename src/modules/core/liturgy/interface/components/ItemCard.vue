<template>
  <div
    class="lit-card"
    :class="{
      'lit-card--done': item.done,
      'lit-card--playing': playing,
      'lit-card--locked': locked,
    }"
    :style="{ '--item-color': item.color || defaultColor }"
  >
    <!-- Concluído -->
    <v-checkbox-btn
      :model-value="!!item.done"
      :color="item.color || defaultColor"
      density="compact"
      class="lit-card__check"
      :aria-label="t('actions.mark_done')"
      @update:model-value="$emit('toggle-done', item)"
    />

    <span v-if="item.duration" class="lit-card__duration">
      <v-icon icon="mdi-timer-outline" size="14" />
      {{ item.duration }} {{ t("units.min") }}
    </span>

    <v-icon :icon="icon" size="34" class="lit-card__icon" />

    <!-- Texto: clicar executa (ou edita, se for anotação). Também é a alça de arraste. -->
    <button type="button" class="lit-card__text" data-handle="true" @click="$emit('execute', item)">
      <span class="lit-card__title">{{ item.title || t("placeholders.untitled") }}</span>
      <span v-if="item.subtitle || modeLabel" class="lit-card__subtitle">
        <span v-if="modeLabel" class="lit-card__chip">{{ modeLabel }}</span>
        {{ stripHtml(item.subtitle) }}
      </span>
    </button>

    <v-tooltip v-if="item.notes" :text="item.notes" location="top" max-width="280">
      <template v-slot:activator="{ props }">
        <v-icon v-bind="props" icon="mdi-note-text-outline" size="18" color="warning" class="mx-1 lit-card__notes" />
      </template>
    </v-tooltip>

    <!-- Música: escolher versão na hora (no mobile fica no menu ⋮) -->
    <div v-if="item.kind == 'song'" class="lit-card__group lit-card__group--versions">
      <v-menu location="bottom end">
        <template v-slot:activator="{ props }">
          <button v-bind="props" type="button" class="lit-card__action" :title="t('music.versions')">
            <v-icon icon="mdi-playlist-music" size="20" />
          </button>
        </template>
        <v-list density="compact">
          <v-list-subheader>{{ item.title }}</v-list-subheader>
          <v-list-item
            v-for="opt in songModes"
            :key="opt.mode"
            :prepend-icon="opt.icon"
            :title="t(opt.label)"
            :disabled="opt.mode == 'instrumental' && item.payload?.has_instrumental_music === false"
            @click="$emit('execute', item, opt.mode)"
          />
        </v-list>
      </v-menu>
    </div>

    <div v-if="executable" class="lit-card__group">
      <button
        type="button"
        class="lit-card__action lit-card__action--play"
        :title="playing ? t('actions.stop') : t('actions.play')"
        @click="$emit('execute', item)"
      >
        <v-icon :icon="playing ? 'mdi-stop' : 'mdi-play'" size="22" />
      </button>
    </div>

    <!-- Editar / duplicar / excluir (some no modo apresentação) -->
    <div v-if="!locked" class="lit-card__group lit-card__group--end">
      <button type="button" class="lit-card__action" :title="t('actions.edit')" @click="$emit('edit', item)">
        <v-icon icon="mdi-pencil-outline" size="18" />
      </button>
      <button type="button" class="lit-card__action" :title="t('actions.clone')" @click="$emit('clone', item)">
        <v-icon icon="mdi-content-copy" size="18" />
      </button>
      <button
        type="button"
        class="lit-card__action lit-card__action--danger"
        :title="t('actions.delete')"
        @click="$emit('remove', item)"
      >
        <v-icon icon="mdi-delete-outline" size="18" />
      </button>
    </div>
    <div v-if="!locked || item.kind == 'song' || item.notes" class="lit-card__group lit-card__group--mobile">
      <v-menu location="bottom end">
        <template v-slot:activator="{ props }">
          <button v-bind="props" type="button" class="lit-card__action" :title="t('actions.more')">
            <v-icon icon="mdi-dots-vertical" size="20" />
          </button>
        </template>
        <v-list density="compact">
          <template v-if="item.kind == 'song'">
            <v-list-subheader>{{ t("music.versions") }}</v-list-subheader>
            <v-list-item
              v-for="opt in songModes"
              :key="opt.mode"
              :prepend-icon="opt.icon"
              :title="t(opt.label)"
              :disabled="opt.mode == 'instrumental' && item.payload?.has_instrumental_music === false"
              @click="$emit('execute', item, opt.mode)"
            />
            <v-divider />
          </template>
          <v-list-item v-if="item.notes" prepend-icon="mdi-note-text-outline" :title="item.notes" class="text-caption" />
          <template v-if="!locked">
            <v-list-item prepend-icon="mdi-pencil-outline" :title="t('actions.edit')" @click="$emit('edit', item)" />
            <v-list-item prepend-icon="mdi-content-copy" :title="t('actions.clone')" @click="$emit('clone', item)" />
            <v-list-item
              prepend-icon="mdi-delete-outline"
              :title="t('actions.delete')"
              base-color="error"
              @click="$emit('remove', item)"
            />
          </template>
        </v-list>
      </v-menu>
    </div>
  </div>
</template>

<script>
import { ITEM_TYPES } from "./ItemDialog.vue";

const SONG_MODES = [
  { mode: "audio", icon: "mdi-play-box-multiple", label: "music.sung" },
  { mode: "instrumental", icon: "mdi-play-box-multiple-outline", label: "music.instrumental" },
  { mode: "no_audio", icon: "mdi-checkbox-multiple-blank-outline", label: "music.no_audio" },
  { mode: "lyric", icon: "mdi-text-box-outline", label: "music.lyric" },
];

export default {
  name: "LiturgyItemCard",
  props: {
    item: { type: Object, required: true },
    locked: Boolean,
    playing: Boolean,
    defaultColor: { type: String, default: "#003366" },
  },
  emits: ["execute", "edit", "clone", "remove", "toggle-done"],
  data: () => ({ songModes: SONG_MODES }),
  computed: {
    icon() {
      return ITEM_TYPES.find((t) => t.value == this.item.kind)?.icon || "mdi-file-outline";
    },
    executable() {
      return this.item.kind != "note";
    },
    modeLabel() {
      if (this.item.kind != "song") return "";
      const opt = SONG_MODES.find((o) => o.mode == (this.item.payload?.mode || "audio"));
      return opt ? this.t(opt.label) : "";
    },
  },
  methods: {
    t(text) {
      return this.$t(`modules.liturgy.${text}`);
    },
    stripHtml(text) {
      return String(text || "").replace(/<[^>]*>/g, "");
    },
  },
};
</script>

<style scoped>
.lit-card {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 54px;
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.07);
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
}
.lit-card::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--item-color);
}
.lit-card:hover {
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}
.lit-card--done {
  background: color-mix(in srgb, var(--item-color) 8%, rgb(var(--v-theme-surface)));
}
.lit-card--playing {
  border-color: var(--item-color);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--item-color) 35%, transparent);
}
.lit-card__check {
  flex: 0 0 auto;
  margin-left: 8px;
}
.lit-card__duration {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}
.lit-card__icon {
  flex-shrink: 0;
  margin: 0 4px 0 12px;
  color: var(--item-color);
}
.lit-card__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 8px 12px;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.lit-card__title {
  font-size: 1rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lit-card__subtitle {
  margin-top: 2px;
  font-size: 0.8rem;
  opacity: 0.65;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lit-card__chip {
  display: inline-block;
  margin-right: 6px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--item-color);
  background: color-mix(in srgb, var(--item-color) 14%, transparent);
}
.lit-card--done .lit-card__title,
.lit-card--done .lit-card__subtitle,
.lit-card--done .lit-card__icon,
.lit-card--done .lit-card__duration {
  opacity: 0.5;
  text-decoration: line-through;
}
.lit-card__group {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2px;
  align-self: stretch;
  padding: 0 6px;
  border-left: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}
.lit-card__action {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  background: none;
  color: rgba(var(--v-theme-on-surface), 0.6);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.lit-card__action:hover {
  background: rgba(var(--v-theme-on-surface), 0.08);
  color: rgb(var(--v-theme-on-surface));
}
.lit-card__action:focus-visible,
.lit-card__text:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.lit-card__action--play {
  color: var(--item-color);
}
.lit-card__action--danger:hover {
  color: rgb(var(--v-theme-error));
}

.lit-card__group--mobile {
  display: none;
}
/* Mobile: menos ações visíveis, mais espaço para o texto. */
@media (max-width: 600px) {
  .lit-card__group--mobile {
    display: flex;
  }
  .lit-card__duration,
  .lit-card__group--end,
  .lit-card__group--versions,
  .lit-card__notes {
    display: none;
  }
  .lit-card__icon {
    margin-left: 4px;
  }
}
</style>
