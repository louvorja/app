<template>
  <v-bottom-sheet v-model="open" :scrim="true" content-class="lj-cust-sheet">
    <template v-slot:activator="{ props: activatorProps }">
      <v-btn
        class="ms-2"
        icon="mdi-palette"
        variant="text"
        size="small"
        :title="$t('components.customization.title')"
        v-bind="activatorProps"
      />
    </template>

    <v-card class="lj-cust-card" rounded="t-xl">
      <slot />
    </v-card>
  </v-bottom-sheet>
</template>

<script>
import { computed } from "vue";

export default {
  name: "CustomizationBarComponent",
  // O CustomizationTools mostra o botão de fechar no próprio cabeçalho.
  provide() {
    return {
      closeCustomization: () => (this.open = false),
      customizationOpen: computed(() => this.open),
    };
  },
  data: () => ({
    open: false,
  }),
};
</script>

<style>
.lj-cust-sheet {
  max-width: 1400px !important;
  margin: 0 auto;
}
.lj-cust-card {
  overflow: hidden;
}
</style>
