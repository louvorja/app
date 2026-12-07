<template>
  <!-- Papel de parede da projeção (também usado na prévia). -->
  <div class="lj-wall" :style="{ backgroundColor: config.color || '#000' }">
    <img
      v-if="config.type == 'image' && config.image"
      :src="config.image"
      class="lj-wall__img"
      :style="{ objectFit: config.fit || 'cover' }"
      alt=""
    />
    <div
      v-if="config.dim > 0"
      class="lj-wall__dim"
      :style="{ opacity: Math.min(config.dim, 90) / 100 }"
    />
    <div v-if="config.message" class="lj-wall__message">
      {{ config.message }}
    </div>
    <div v-if="config.show_clock" class="lj-wall__clock">{{ clock }}</div>
  </div>
</template>

<script>
export default {
  name: "WallpaperScreen",
  props: {
    config: { type: Object, default: () => ({}) },
  },
  data: () => ({
    clock: "",
  }),
  methods: {
    tick() {
      const d = new Date();
      this.clock = `${String(d.getHours()).padStart(2, "0")}:${String(
        d.getMinutes(),
      ).padStart(2, "0")}`;
    },
  },
  mounted() {
    this.tick();
    this.timer = setInterval(this.tick, 1000);
  },
  beforeUnmount() {
    clearInterval(this.timer);
  },
};
</script>

<style scoped>
.lj-wall {
  position: absolute;
  inset: 0;
  overflow: hidden;
  container-type: size;
}
.lj-wall__img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.lj-wall__dim {
  position: absolute;
  inset: 0;
  background: #000;
}
.lj-wall__message {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  max-width: 86%;
  padding: 1.2cqh 4cqw;
  border-radius: 2.4cqh;
  font-family: DINCondensedBold, sans-serif;
  font-size: 10cqh;
  line-height: 1.15;
  text-align: center;
  text-transform: uppercase;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  text-shadow: 0 0.4cqh 1.2cqh rgba(0, 0, 0, 0.4);
}
.lj-wall__clock {
  position: absolute;
  right: 3cqw;
  bottom: 4cqh;
  padding: 0.6cqh 2cqw;
  border-radius: 999px;
  font-family: DINCondensedBold, sans-serif;
  font-size: 7cqh;
  line-height: 1.1;
  color: #fff;
  background: rgba(0, 0, 0, 0.45);
  font-variant-numeric: tabular-nums;
}
</style>
