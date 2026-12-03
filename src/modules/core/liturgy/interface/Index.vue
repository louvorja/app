<template>
  <ModuleContainer :manifest="manifest" compact>
    <template v-slot:header>
      <div class="lit-head">
        <!-- Dias da semana (hoje com estrela) -->
        <nav ref="dayTabs" class="lit-days" :aria-label="t('title')">
          <button
            v-for="(day, i) in weekdays"
            :key="day"
            type="button"
            class="lit-day"
            :class="{ 'is-active': activeDay == day, 'is-today': i == todayIndex }"
            :title="t(`weekdays.${day}`)"
            @click="activeDay = day"
          >
            <v-icon :icon="i == todayIndex ? 'mdi-calendar-star' : 'mdi-calendar-blank'" size="16" class="lit-day__icon" />
            <span>{{ isMobile ? t(`weekdays_short.${day}`) : t(`weekdays.${day}`) }}</span>
            <span v-if="countFor(day)" class="lit-day__count">{{ countFor(day) }}</span>
          </button>
        </nav>

        <!-- Barra de ações -->
        <div class="lit-toolbar">
          <v-btn
            v-if="!locked"
            color="primary"
            variant="flat"
            size="small"
            prepend-icon="mdi-plus"
            @click="openDialog(null, 'song')"
          >
            {{ t("actions.add") }}
          </v-btn>
          <v-btn
            v-if="!locked && !isMobile"
            variant="tonal"
            size="small"
            prepend-icon="mdi-view-agenda-outline"
            @click="openDialog(null, 'block')"
          >
            {{ t("actions.add_block") }}
          </v-btn>

          <v-menu v-if="!locked && !isMobile">
            <template v-slot:activator="{ props }">
              <v-btn v-bind="props" variant="text" size="small" prepend-icon="mdi-checkbox-multiple-marked-outline" append-icon="mdi-chevron-down">
                {{ t("ribbon.items") }}
              </v-btn>
            </template>
            <v-list density="compact">
              <v-list-item prepend-icon="mdi-check-all" :title="t('actions.mark_all')" @click="markAll(true)" />
              <v-list-item prepend-icon="mdi-checkbox-blank-outline" :title="t('actions.unmark_all')" @click="markAll(false)" />
              <v-list-item prepend-icon="mdi-swap-horizontal" :title="t('actions.invert')" @click="invertDone" />
              <v-divider />
              <v-list-item prepend-icon="mdi-delete-sweep-outline" :title="t('actions.remove_done')" base-color="error" @click="removeDone" />
            </v-list>
          </v-menu>

          <v-spacer />

          <!-- Tempo total e horário -->
          <div v-if="totalDuration" class="lit-total" :title="t('data.total')">
            <v-icon icon="mdi-timer-outline" size="16" />
            <span>{{ formatDuration(totalDuration) }}</span>
            <span v-if="timeRange" class="lit-total__range">· {{ timeRange }}</span>
          </div>

          <v-btn
            v-if="!isMobile"
            :variant="showNotes ? 'tonal' : 'text'"
            :color="showNotes ? 'primary' : undefined"
            size="small"
            icon="mdi-notebook-edit-outline"
            :title="t('actions.toggle_notes')"
            @click="showNotes = !showNotes"
          />
          <v-btn
            :variant="locked ? 'tonal' : 'text'"
            :color="locked ? 'warning' : undefined"
            size="small"
            :icon="locked ? 'mdi-lock' : 'mdi-lock-open-variant-outline'"
            :title="t('actions.toggle_lock')"
            @click="locked = !locked"
          />

          <v-menu :close-on-content-click="false">
            <template v-slot:activator="{ props }">
              <v-btn v-bind="props" variant="text" size="small" icon="mdi-dots-vertical" :title="t('actions.more')" />
            </template>
            <v-list density="compact" min-width="280">
              <template v-if="isMobile && !locked">
                <v-list-item prepend-icon="mdi-view-agenda-outline" :title="t('actions.add_block')" @click="openDialog(null, 'block')" />
                <v-list-item prepend-icon="mdi-check-all" :title="t('actions.mark_all')" @click="markAll(true)" />
                <v-list-item prepend-icon="mdi-checkbox-blank-outline" :title="t('actions.unmark_all')" @click="markAll(false)" />
                <v-list-item prepend-icon="mdi-delete-sweep-outline" :title="t('actions.remove_done')" @click="removeDone" />
                <v-divider />
              </template>
              <v-list-item>
                <v-checkbox-btn v-model="markOnExecute" :label="t('ribbon.mark_on_access')" density="compact" />
              </v-list-item>
              <v-divider />
              <v-list-item v-if="!locked" prepend-icon="mdi-content-duplicate" :title="t('copy.title')" @click="openCopy" />
              <v-list-item v-if="!locked" prepend-icon="mdi-broom" :title="t('clear.title')" @click="clearDay" />
              <v-divider />
              <v-list-item prepend-icon="mdi-file-pdf-box" :title="t('export.pdf_tooltip')" @click="exportDialog = true" />
              <v-list-item prepend-icon="mdi-download" :title="t('export.backup_tooltip')" @click="exportBackup" />
              <v-list-item prepend-icon="mdi-upload" :title="t('export.import_tooltip')" @click="triggerImport" />
            </v-list>
          </v-menu>
          <input ref="importInput" type="file" accept="application/json" class="d-none" @change="onImportFile" />
        </div>

        <!-- Mobile: alterna entre a liturgia e as anotações do dia -->
        <div v-if="isMobile" class="lit-panes">
          <button type="button" :class="{ 'is-active': mobilePane == 'timeline' }" @click="mobilePane = 'timeline'">
            {{ t("title") }}
          </button>
          <button type="button" :class="{ 'is-active': mobilePane == 'notes' }" @click="mobilePane = 'notes'">
            {{ t("notes.title") }}
          </button>
        </div>
      </div>
    </template>

    <div class="lit-body">
      <!-- Linha do tempo -->
      <section v-show="!isMobile || mobilePane == 'timeline'" class="lit-timeline">
        <div v-if="!day.items.length" class="lit-empty">
          <v-icon icon="mdi-script-text-outline" size="56" class="mb-3" />
          <div class="text-h6">{{ t("data.empty") }}</div>
          <div class="text-body-2 mb-4">{{ t("data.empty_hint") }}</div>
          <v-btn v-if="!locked" color="primary" prepend-icon="mdi-plus" @click="openDialog(null, 'song')">
            {{ t("actions.add") }}
          </v-btn>
        </div>

        <draggable
          v-else
          v-model="day.items"
          item-key="id"
          handle="[data-handle='true']"
          :disabled="locked"
          :animation="150"
          ghost-class="lit-ghost"
          :delay="200"
          delay-on-touch-only
          :touch-start-threshold="5"
          class="lit-list"
          @start="onDragStart"
          @end="onDragEnd"
        >
          <template #item="{ element }">
            <div
              :class="[
                element.kind == 'block' ? 'lit-row-block' : 'lit-row',
                {
                  'lit-row--in-block': meta[element.id]?.blockId,
                  'lit-row--collapsed': isCollapsedChild(element),
                  'lit-row--done': element.done,
                  'lit-row--dragging-child': draggingChildren.has(element.id),
                },
              ]"
              :style="meta[element.id]?.blockId ? { '--block-color': blockColor(meta[element.id].blockId) } : {}"
            >
              <!-- Bloco -->
              <div
                v-if="element.kind == 'block'"
                class="lit-block"
                :style="{ '--cat-color': element.color || defaultColor }"
                data-handle="true"
              >
                <span class="lit-block__line" />
                <span class="lit-block__text">
                  <span v-if="element.time" class="lit-block__time">{{ element.time }}</span>
                  {{ element.title || t("placeholders.block") }}
                  <span class="lit-block__sum">{{ formatDuration(blockDuration(element.id)) }}</span>
                  <button
                    v-if="!locked"
                    type="button"
                    class="lit-block__action"
                    :title="t('actions.edit')"
                    @click.stop="openDialog(element)"
                  >
                    <v-icon icon="mdi-pencil-outline" size="16" />
                  </button>
                </span>
                <span class="lit-block__line" />
                <button
                  type="button"
                  class="lit-block__action lit-block__collapse"
                  :aria-expanded="!collapsed.has(element.id)"
                  :title="collapsed.has(element.id) ? t('actions.expand') : t('actions.collapse')"
                  @click.stop="toggleCollapse(element.id)"
                >
                  <v-icon :icon="collapsed.has(element.id) ? 'mdi-chevron-down' : 'mdi-chevron-up'" size="18" />
                </button>
              </div>

              <!-- Item -->
              <template v-else>
                <div class="lit-meta">
                  <div v-if="meta[element.id]?.time" class="lit-meta__time">{{ meta[element.id].time }}</div>
                  <div class="lit-meta__line" />
                </div>
                <div class="lit-row__card">
                  <ItemCard
                    :item="element"
                    :locked="locked"
                    :playing="isPlaying(element)"
                    :default-color="defaultColor"
                    @execute="execute"
                    @edit="openDialog"
                    @clone="cloneItem"
                    @remove="removeItem"
                    @toggle-done="toggleDone"
                  />
                </div>
              </template>
            </div>
          </template>
        </draggable>
      </section>

      <!-- Anotações do dia -->
      <aside
        v-if="isMobile ? mobilePane == 'notes' : showNotes"
        class="lit-notes"
      >
        <div class="lit-notes__head">
          <v-icon icon="mdi-notebook-edit-outline" size="18" />
          {{ t("notes.title") }} — {{ t(`weekdays.${activeDay}`) }}
        </div>
        <v-textarea
          v-model="day.notes"
          :placeholder="t('notes.placeholder')"
          variant="solo-filled"
          flat
          auto-grow
          rows="10"
          hide-details
          class="lit-notes__text"
        />
        <div v-if="totalDuration" class="lit-notes__foot">
          {{ t("data.total") }}: <strong>{{ formatDuration(totalDuration) }}</strong>
        </div>
      </aside>
    </div>

    <ItemDialog
      v-model="dialog"
      :item="editingItem"
      :initial-kind="dialogKind"
      @save="saveItem"
      @remove="(it) => { dialog = false; removeItem(it); }"
    />

    <!-- Copiar liturgia de outro dia -->
    <v-dialog v-model="copyDialog" max-width="420">
      <v-card>
        <v-card-title>{{ t("copy.title") }}</v-card-title>
        <v-card-text>
          <p class="text-body-2 mb-3">{{ t("copy.description") }}</p>
          <v-select
            v-model="copySource"
            :items="weekdays.filter((d) => d != activeDay).map((d) => ({ value: d, title: t(`weekdays.${d}`) }))"
            :label="t('copy.select_label')"
            variant="outlined"
            density="compact"
            hide-details
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn @click="copyDialog = false">{{ t("actions.cancel") }}</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!copySource" @click="doCopy">
            {{ t("copy.confirm") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ExportPdfDialog v-model="exportDialog" :active-day="activeDay" @confirm="onExportPdfConfirm" />
  </ModuleContainer>
</template>

<script>
import draggable from "vuedraggable";
import manifest from "../manifest.json";
import ModuleContainer from "@/components/ModuleContainer.vue";
import ItemDialog from "./components/ItemDialog.vue";
import ItemCard from "./components/ItemCard.vue";
import ExportPdfDialog from "./components/ExportPdfDialog.vue";
import { WEEKDAYS, DEFAULT_COLOR, computeTimeline, addMinutes, newBlock, newItem } from "@/helpers/Liturgy";

export default {
  name: manifest.id,
  components: { ModuleContainer, draggable, ItemDialog, ItemCard, ExportPdfDialog },
  data: () => ({
    weekdays: WEEKDAYS,
    defaultColor: DEFAULT_COLOR,
    activeDay: WEEKDAYS[new Date().getDay()],
    todayIndex: new Date().getDay(),
    liturgy: null,
    dialog: false,
    dialogKind: "song",
    editingItem: null,
    exportDialog: false,
    copyDialog: false,
    copySource: null,
    collapsed: new Set(),
    draggingChildren: new Set(),
    mobilePane: "timeline",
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
    /* COMPUTEDS OBRIGATÓRIAS - FIM */
    manifest() {
      return manifest;
    },
    isMobile() {
      return this.$vuetify.display.width <= 600;
    },
    day() {
      return this.liturgy.days[this.activeDay];
    },
    timeline() {
      return computeTimeline(this.day.items);
    },
    // id -> { blockId, time }
    meta() {
      const map = {};
      this.timeline.forEach((m) => (map[m.item.id] = m));
      return map;
    },
    totalDuration() {
      return this.day.items.reduce((sum, i) => sum + (i.kind == "block" ? 0 : Number(i.duration) || 0), 0);
    },
    timeRange() {
      const timed = this.timeline.filter((m) => m.item.kind != "block" && m.time);
      if (!timed.length) return "";
      const last = timed[timed.length - 1];
      return `${timed[0].time}–${addMinutes(last.time, Number(last.item.duration) || 0)}`;
    },
    showNotes: {
      get() {
        return this.$userdata.get("modules.liturgy.show_notes", false) === true;
      },
      set(value) {
        this.$userdata.set("modules.liturgy.show_notes", value);
      },
    },
    locked: {
      get() {
        return this.$userdata.get("modules.liturgy.locked", false) === true;
      },
      set(value) {
        this.$userdata.set("modules.liturgy.locked", value);
      },
    },
    markOnExecute: {
      get() {
        return this.$userdata.get("modules.liturgy.mark_on_execute", true) !== false;
      },
      set(value) {
        this.$userdata.set("modules.liturgy.mark_on_execute", value);
      },
    },
  },
  watch: {
    liturgy: {
      deep: true,
      handler() {
        this.$liturgy.save(this.liturgy);
      },
    },
    activeDay() {
      this.collapsed = new Set();
      this.$nextTick(() => {
        this.$refs.dayTabs?.querySelector(".lit-day.is-active")?.scrollIntoView({ block: "nearest", inline: "center" });
      });
    },
  },
  methods: {
    t(text) {
      return this.$t(`modules.${this.module_id}.${text}`);
    },
    countFor(day) {
      return this.liturgy.days[day].items.filter((i) => i.kind != "block").length;
    },
    formatDuration(min) {
      if (!min) return `0 ${this.t("units.min")}`;
      const h = Math.floor(min / 60);
      const m = min % 60;
      return h ? `${h}h${m ? ` ${m}min` : ""}` : `${m} ${this.t("units.min")}`;
    },
    blockColor(blockId) {
      return this.day.items.find((i) => i.id == blockId)?.color || this.defaultColor;
    },
    blockChildren(blockId) {
      return this.timeline.filter((m) => m.blockId == blockId).map((m) => m.item);
    },
    blockDuration(blockId) {
      return this.blockChildren(blockId).reduce((s, i) => s + (Number(i.duration) || 0), 0);
    },
    isCollapsedChild(item) {
      const blockId = this.meta[item.id]?.blockId;
      return !!blockId && this.collapsed.has(blockId);
    },
    toggleCollapse(id) {
      const s = new Set(this.collapsed);
      s.has(id) ? s.delete(id) : s.add(id);
      this.collapsed = s;
    },

    /* ---------- Arrastar: o bloco leva seus itens junto ---------- */
    onDragStart(evt) {
      const item = this.day.items[evt.oldIndex];
      this.dragBlock = null;
      if (item?.kind == "block") {
        const children = this.blockChildren(item.id);
        this.dragBlock = { id: item.id, children: children.map((c) => c.id) };
        this.draggingChildren = new Set(this.dragBlock.children);
      }
    },
    onDragEnd() {
      if (this.dragBlock?.children.length) {
        const ids = new Set(this.dragBlock.children);
        const items = this.day.items;
        const children = items.filter((i) => ids.has(i.id));
        const rest = items.filter((i) => !ids.has(i.id));
        const at = rest.findIndex((i) => i.id == this.dragBlock.id);
        rest.splice(at + 1, 0, ...children);
        this.day.items = rest;
      }
      this.dragBlock = null;
      this.draggingChildren = new Set();
    },

    /* ---------- Itens ---------- */
    openDialog(item = null, kind = "song") {
      this.editingItem = item;
      this.dialogKind = kind;
      this.dialog = true;
    },
    saveItem(data) {
      if (this.editingItem) {
        Object.assign(this.editingItem, data);
        return;
      }
      const item =
        data.kind == "block"
          ? Object.assign(newBlock(data.title, data.time), { color: data.color })
          : newItem(data.kind, data.payload, data);
      this.day.items.push(item);
    },
    cloneItem(item) {
      const index = this.day.items.findIndex((i) => i.id == item.id);
      const copy = JSON.parse(JSON.stringify(item));
      copy.id = this.$liturgy.uid();
      copy.done = false;
      this.day.items.splice(index + 1, 0, copy);
    },
    removeItem(item) {
      this.$alert.yesno(`modules.${this.module_id}.dialog.remove_confirm`, (btn) => {
        if (btn != "yes") return;
        const index = this.day.items.findIndex((i) => i.id == item.id);
        if (index >= 0) this.day.items.splice(index, 1);
      });
    },
    toggleDone(item) {
      item.done = !item.done;
    },
    markAll(value) {
      this.day.items.forEach((i) => {
        if (i.kind != "block") i.done = value;
      });
    },
    invertDone() {
      this.day.items.forEach((i) => {
        if (i.kind != "block") i.done = !i.done;
      });
    },
    removeDone() {
      if (!this.day.items.some((i) => i.done)) return;
      this.$alert.yesno(`modules.${this.module_id}.dialog.remove_done_confirm`, (btn) => {
        if (btn == "yes") this.day.items = this.day.items.filter((i) => !i.done);
      });
    },

    /* ---------- Execução ---------- */
    isPlaying(item) {
      if (!this.$appdata.get("popup")) return false;
      const popupModule = this.$appdata.get("popup_module");
      const p = item.payload || {};
      switch (item.kind) {
        case "song":
          return popupModule == "media" && this.$appdata.get("modules.media.id_music") == p.id_music;
        case "bible":
          return popupModule == "bible" && this.$appdata.get("modules.bible.data.scriptural_reference") == p.scriptural_reference;
        case "link":
        case "media":
          return popupModule == "link" && this.$appdata.get("modules.link.data.url") == p.url;
        case "sermon":
          return popupModule == "sermon" && this.$appdata.get("modules.sermon.data.id") == item.id;
      }
      return false;
    },
    execute(item, mode = null) {
      if (item.kind == "note") {
        if (!this.locked) this.openDialog(item);
        return;
      }
      if (!mode && this.isPlaying(item)) {
        this.$popup.exit();
        return;
      }
      this.$liturgy.play(item, mode);
      if (this.markOnExecute) item.done = true;
    },

    /* ---------- Dia ---------- */
    openCopy() {
      this.copySource = null;
      this.copyDialog = true;
    },
    doCopy() {
      const source = this.copySource;
      const text = this.t("copy.confirm_text")
        .replace("{source}", this.t(`weekdays.${source}`))
        .replace("{target}", this.t(`weekdays.${this.activeDay}`));
      this.$alert.yesno({ text, translate: false }, (btn) => {
        if (btn != "yes") return;
        const items = JSON.parse(JSON.stringify(this.liturgy.days[source].items));
        items.forEach((i) => {
          i.id = this.$liturgy.uid();
          i.done = false;
        });
        this.day.items = items;
        this.copyDialog = false;
      });
    },
    clearDay() {
      const text = this.t("clear.confirm_text").replace("{day}", this.t(`weekdays.${this.activeDay}`));
      this.$alert.yesno({ text, translate: false }, (btn) => {
        if (btn == "yes") this.day.items = [];
      });
    },

    /* ---------- Arquivos ---------- */
    async onExportPdfConfirm(days) {
      const { generateLiturgyPdf } = await import("../pdf.js");
      const dayLabels = {};
      this.weekdays.forEach((day) => (dayLabels[day] = this.t(`weekdays.${day}`)));
      const doc = generateLiturgyPdf(days, this.liturgy, dayLabels, this.t("export.pdf_doc_title"));
      doc.save(`liturgia-${new Date().toISOString().slice(0, 10)}.pdf`);
    },
    exportBackup() {
      const json = this.$liturgy.exportData(this.liturgy);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `liturgia-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    },
    triggerImport() {
      this.$refs.importInput.click();
    },
    onImportFile(event) {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        let imported;
        try {
          imported = this.$liturgy.importData(reader.result);
        } catch (e) {
          this.$alert.error({ text: `modules.${this.module_id}.export.import_error`, error: e });
          return;
        }
        this.$alert.yesno(`modules.${this.module_id}.export.import_confirm`, (btn) => {
          if (btn == "yes") this.liturgy = imported;
        });
      };
      reader.onerror = () => this.$alert.error({ text: `modules.${this.module_id}.export.import_error` });
      reader.readAsText(file);
    },
  },
  created() {
    this.liturgy = this.$liturgy.load();
  },
};
</script>

<style scoped>
/* ---------- Cabeçalho ---------- */
.lit-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  white-space: normal;
  font-size: 0.875rem;
}
.lit-days {
  display: flex;
  gap: 6px;
}
.lit-day {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  padding: 4px 10px;
  border-radius: 10px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.15);
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}
.lit-day:hover {
  background: rgba(var(--v-theme-primary), 0.06);
}
.lit-day.is-active {
  color: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
  font-weight: 700;
}
.lit-day.is-today .lit-day__icon {
  color: #fb8c00;
}
.lit-day__count {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 700;
  color: #fff;
  background: rgba(var(--v-theme-primary), 0.75);
}
.lit-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.lit-total {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 600;
  white-space: nowrap;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}
.lit-total__range {
  font-weight: 500;
  opacity: 0.8;
}
.lit-panes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.lit-panes button {
  min-height: 38px;
  border-radius: 8px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.15);
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.lit-panes button.is-active {
  color: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}

/* ---------- Corpo ---------- */
.lit-body {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 12px 16px 24px;
  min-height: 100%;
}
.lit-timeline {
  flex: 1;
  min-width: 0;
}
.lit-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 64px 16px;
  opacity: 0.85;
}
.lit-list {
  display: flex;
  flex-direction: column;
}

/* Item: [horário 64px | linha] + cartão */
.lit-row {
  display: flex;
  align-items: stretch;
  transition: opacity 0.2s ease;
}
.lit-row--in-block {
  background: color-mix(in srgb, var(--block-color) 6%, transparent);
}
.lit-row--collapsed,
.lit-row--dragging-child {
  display: none;
}
.lit-meta {
  width: 64px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 18px;
}
.lit-meta__time {
  font-size: 0.95rem;
  font-weight: 700;
  line-height: 1;
  margin-bottom: 6px;
  color: rgb(var(--v-theme-primary));
}
.lit-row--done .lit-meta__time {
  opacity: 0.5;
  text-decoration: line-through;
}
.lit-meta__line {
  flex: 1;
  width: 2px;
  min-height: 14px;
  background: rgba(var(--v-theme-on-surface), 0.12);
}
.lit-row__card {
  flex: 1;
  min-width: 0;
  padding: 6px 12px 6px 0;
}

/* Bloco: faixa com linhas na cor do bloco */
.lit-block {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 18px 0 4px;
  padding: 10px 52px 10px 16px;
  border-radius: 14px;
  cursor: grab;
  user-select: none;
  background: color-mix(in srgb, var(--cat-color) 10%, transparent);
}
.lit-block:active {
  cursor: grabbing;
}
.lit-block__line {
  flex: 1;
  height: 3px;
  min-width: 12px;
  opacity: 0.7;
  background: var(--cat-color);
}
.lit-block__text {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 75%;
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  color: var(--cat-color);
}
.lit-block__time,
.lit-block__sum {
  padding: 2px 10px;
  border-radius: 8px;
  font-size: 0.82rem;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}
.lit-block__sum {
  font-weight: 500;
  opacity: 0.8;
}
.lit-block__action {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 8px;
  background: none;
  color: var(--cat-color);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease, background-color 0.15s ease;
}
.lit-block:hover .lit-block__action,
.lit-block__action:focus-visible {
  opacity: 1;
}
.lit-block__action:hover {
  background: rgba(var(--v-theme-on-surface), 0.08);
}
.lit-block__collapse {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  opacity: 0.7;
}
.lit-ghost {
  opacity: 0.4;
}

/* ---------- Anotações ---------- */
.lit-notes {
  position: sticky;
  top: 0;
  width: 320px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 14px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  background: rgb(var(--v-theme-surface));
}
.lit-notes__head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.lit-notes__foot {
  font-size: 0.8rem;
  opacity: 0.75;
}

/* ---------- Mobile ---------- */
@media (max-width: 600px) {
  .lit-toolbar {
    flex-wrap: nowrap;
  }
  .lit-days {
    overflow-x: auto;
    scrollbar-width: none;
  }
  .lit-days::-webkit-scrollbar {
    display: none;
  }
  .lit-day {
    flex: 0 0 auto;
    min-width: 68px;
  }
  .lit-body {
    padding: 8px 8px 20px;
  }
  .lit-meta {
    width: 48px;
  }
  .lit-row__card {
    padding-right: 4px;
  }
  .lit-notes {
    position: static;
    width: 100%;
  }
  .lit-block {
    padding-left: 10px;
  }
}
</style>
