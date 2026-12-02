<template>
  <ModuleContainer ref="moduleContainer" :manifest="manifest">
    <div class="rc">
      <!-- Status da conexão -->
      <div class="rc-status" :class="is_connected ? 'rc-status--on' : 'rc-status--off'">
        <span class="rc-status__icon">
          <v-icon :icon="is_connected ? 'mdi-lan-connect' : 'mdi-lan-disconnect'" size="26" />
        </span>
        <div class="rc-status__text">
          <div class="rc-status__title">
            {{ is_connected ? t("status.connected") : t("status.disconnected") }}
          </div>
          <div class="rc-status__sub">
            {{ is_connected ? savedUrl : t("status.disconnected_hint") }}
          </div>
        </div>
        <span class="rc-status__dot" />
      </div>

      <!-- Como conectar -->
      <ol v-if="!is_connected" class="rc-steps">
        <li v-for="n in 3" :key="n">
          <span class="rc-steps__num">{{ n }}</span>
          <span v-html="t(`steps.${n}`)" />
        </li>
      </ol>
      <p v-else class="rc-connected-info">
        <v-icon icon="mdi-information-outline" size="16" />
        {{ t("status.connected_info") }}
      </p>

      <!-- Campos -->
      <form v-if="!is_connected" class="rc-form" @submit.prevent="connect">
        <v-text-field
          v-model="url"
          :disabled="loading"
          :label="t('labels.ip')"
          :placeholder="t('labels.ip_placeholder')"
          prepend-inner-icon="mdi-ip-network-outline"
          variant="outlined"
          density="compact"
          inputmode="url"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          hide-details="auto"
          @update:model-value="result = null"
        />
        <v-text-field
          v-model="token"
          :disabled="loading"
          :label="t('labels.token')"
          :type="showToken ? 'text' : 'password'"
          prepend-inner-icon="mdi-key-outline"
          :append-inner-icon="showToken ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
          variant="outlined"
          density="compact"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          hide-details="auto"
          @click:append-inner="showToken = !showToken"
          @update:model-value="result = null"
        />
        <button type="submit" hidden />
      </form>

      <!-- Resultado do teste/conexão -->
      <v-expand-transition>
        <v-alert
          v-if="result"
          :type="result.ok ? 'success' : 'error'"
          variant="tonal"
          density="compact"
          class="rc-result"
          closable
          @click:close="result = null"
        >
          <div class="font-weight-medium">{{ $t(result.message) }}</div>
          <div v-if="result.detail" class="text-caption">{{ result.detail }}</div>
        </v-alert>
      </v-expand-transition>

      <!-- Ações -->
      <div class="rc-actions">
        <template v-if="!is_connected">
          <v-btn
            variant="outlined"
            color="primary"
            prepend-icon="mdi-lan-pending"
            :loading="loading && action == 'test'"
            :disabled="loading"
            @click="test"
          >
            {{ t("labels.test_connection") }}
          </v-btn>
          <v-btn
            variant="flat"
            color="primary"
            prepend-icon="mdi-link-variant"
            :loading="loading && action == 'connect'"
            :disabled="loading"
            @click="connect"
          >
            {{ t("labels.connect") }}
          </v-btn>
        </template>
        <template v-else>
          <v-btn
            variant="outlined"
            color="primary"
            prepend-icon="mdi-lan-pending"
            :loading="loading"
            @click="test"
          >
            {{ t("labels.test_connection") }}
          </v-btn>
          <v-btn variant="flat" color="error" prepend-icon="mdi-link-variant-off" @click="disonnect">
            {{ t("labels.disconnect") }}
          </v-btn>
        </template>
      </div>

      <div class="rc-footnote">
        <v-icon icon="mdi-wifi" size="14" />
        {{ t("info_module") }}
      </div>
    </div>
  </ModuleContainer>
</template>

<script setup>
/* ########################################################### */
/* ####### INSTALAÇÃO DO MODULO ############################## */
/* ########################################################### */
defineOptions({ name: "RemoteControlIndex" });
import { ref, computed, getCurrentInstance, onMounted } from "vue";
import manifest from "../manifest.json";
import ModuleContainer from "@/components/ModuleContainer.vue";
const moduleContainer = ref(null);
const t = (key) => {
  return moduleContainer.value?.t(key) || key;
};
/* ########################################################### */
/* ########################################################### */
/* ########################################################### */

const { proxy } = getCurrentInstance();
const url = ref("");
const token = ref("");
const loading = ref(false);
const action = ref(null);
const showToken = ref(false);
// { ok: boolean, message: chave i18n, detail?: string }
const result = ref(null);

const is_connected = computed(() => {
  return proxy.$userdata.get("remote.is_connected");
});
const savedUrl = computed(() => proxy.$userdata.get("remote.url") || "");

/* ########################################################### */
/* ###################### METHODS ############################# */
/* ########################################################### */

function getUrl(url) {
  url = String(url || "")
    .trim()
    .replace(/\s+/g, "") // remove qualquer espaço na string
    .replace(/\\/g, "/") // converte \ para /
    .replace(/\/+$/, "");

  if (!/^https?:\/\//i.test(url)) {
    url = "http://" + url;
  }

  if (url == "http://") {
    url = "";
  }

  return url;
}

async function testUrl(url) {
  if (!url || url == "http://" || url == "https://") {
    return {
      message: "modules.remote_control.messages.url_not_provided",
      error: "",
      status: false,
    };
  }

  try {
    const response = await fetch(url + "/api/ping?token=" + token.value, {
      method: "GET",
      mode: "cors",
    });

    if (!response.ok) {
      return {
        message: "modules.remote_control.messages.http_error",
        error: `HTTP ${response.status}`,
        status: false,
      };
    }

    const data = await response.json();

    if (data.status != "ok") {
      return {
        message:
          data.code == "INVALID_TOKEN"
            ? "modules.remote_control.messages.invalid_token"
            : "modules.remote_control.messages.error",
        error: data.code,
        status: false,
      };
    }

    return {
      message: "modules.remote_control.messages.success",
      data: data,
      status: true,
    };
  } catch (error) {
    return {
      message: "modules.remote_control.messages.failed_to_connect",
      error: error.message,
      status: false,
    };
  }
}

async function test(kind = "test") {
  action.value = typeof kind == "string" ? kind : "test";
  const target = is_connected.value ? savedUrl.value : getUrl(url.value);
  if (!is_connected.value) url.value = target;

  loading.value = true;
  const ret = await testUrl(target);
  loading.value = false;

  // O código técnico só ajuda quando a mensagem é genérica (falha de rede/HTTP).
  const showDetail =
    !ret.status &&
    ret.error &&
    !ret.message.endsWith("invalid_token") &&
    !ret.message.endsWith("url_not_provided");
  result.value = {
    ok: !!ret.status,
    message: ret.message,
    detail: showDetail ? String(ret.error) : "",
  };
  return !!ret.status;
}

async function connect() {
  proxy.$userdata.set("remote.url", getUrl(url.value));
  proxy.$userdata.set("remote.token", token.value);

  if (!(await test("connect"))) {
    return;
  }

  proxy.$userdata.set("remote.is_connected", true);
}

function disonnect() {
  proxy.$userdata.set("remote.is_connected", false);
  result.value = null;
}

/* ########################################################### */
/* ###################### MOUNTED ############################# */
/* ########################################################### */

onMounted(() => {
  url.value = proxy.$userdata.get("remote.url") || "";
  token.value = proxy.$userdata.get("remote.token") || "";
});
</script>

<style scoped>
.rc {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Status */
.rc-status {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 14px;
  border-radius: 14px;
  border: 1px solid transparent;
}
.rc-status--off {
  background: rgba(var(--v-theme-on-surface), 0.04);
  border-color: rgba(var(--v-theme-on-surface), 0.08);
}
.rc-status--on {
  background: rgba(var(--v-theme-success), 0.1);
  border-color: rgba(var(--v-theme-success), 0.3);
}
.rc-status__icon {
  width: 42px;
  height: 42px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  color: #fff;
}
.rc-status--off .rc-status__icon {
  background: rgba(var(--v-theme-on-surface), 0.35);
}
.rc-status--on .rc-status__icon {
  background: rgb(var(--v-theme-success));
}
.rc-status__text {
  flex: 1;
  min-width: 0;
}
.rc-status__title {
  font-size: 1rem;
  font-weight: 700;
}
.rc-status__sub {
  font-size: 0.8rem;
  opacity: 0.7;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rc-status__dot {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 50%;
  background: rgba(var(--v-theme-on-surface), 0.3);
}
.rc-status--on .rc-status__dot {
  background: rgb(var(--v-theme-success));
  box-shadow: 0 0 0 0 rgba(var(--v-theme-success), 0.6);
  animation: rc-pulse 2s infinite;
}
@keyframes rc-pulse {
  70% {
    box-shadow: 0 0 0 8px rgba(var(--v-theme-success), 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(var(--v-theme-success), 0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .rc-status__dot {
    animation: none !important;
  }
}

/* Passos */
.rc-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.85rem;
}
.rc-steps li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  line-height: 1.4;
}
.rc-steps__num {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-size: 0.75rem;
  font-weight: 700;
  color: #fff;
  background: rgb(var(--v-theme-primary));
}
.rc-steps :deep(b) {
  color: rgb(var(--v-theme-primary));
}
.rc-connected-info {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 0.85rem;
  opacity: 0.8;
}

/* Campos e ações */
.rc-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rc-result {
  margin: 0;
}
.rc-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}
.rc-actions > * {
  flex: 1 1 160px;
}
.rc-footnote {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding-top: 12px;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  font-size: 0.75rem;
  line-height: 1.4;
  opacity: 0.65;
}
</style>
