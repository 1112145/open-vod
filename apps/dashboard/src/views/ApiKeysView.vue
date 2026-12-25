<script setup lang="ts">
import type { ApiKey, ApiKeyScope } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import SecretValue from "@/components/SecretValue.vue";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { attempt, confirmAction } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { useLibrary } from "@/lib/library";

const DAY_MS = 86_400_000;
const { api } = useLibrary();
const keys = ref<ApiKey[]>([]);
const creating = ref(false);
const name = ref("");
const scope = ref<ApiKeyScope>("playback");
const days = ref("");
const key = ref("");

async function load(): Promise<void> {
  await attempt(async () => {
    keys.value = await api.apiKeys.list();
  });
}
onMounted(load);

function start(): void {
  name.value = "";
  scope.value = "playback";
  days.value = "";
  key.value = "";
  creating.value = true;
}
async function create(): Promise<void> {
  await attempt(async () => {
    const expiresAt = days.value
      ? new Date(Date.now() + Number(days.value) * DAY_MS).toISOString()
      : null;
    key.value = (await api.apiKeys.create({ name: name.value, scope: scope.value, expiresAt })).key;
  });
  await load();
}
async function revoke(apiKey: ApiKey): Promise<void> {
  const confirmed = await confirmAction({
    title: `Revoke "${apiKey.name}"?`,
    text: "Programs that use this key stop working at once. This cannot be undone.",
    action: "Revoke key",
  });
  if (confirmed && (await attempt(() => api.apiKeys.revoke(apiKey.id), "Key revoked"))) await load();
}
function state(apiKey: ApiKey): string {
  if (apiKey.revokedAt) return "Revoked";
  if (!apiKey.expiresAt) return "Active";
  return Date.parse(apiKey.expiresAt) <= Date.now() ? "Expired" : `Until ${formatDate(apiKey.expiresAt)}`;
}
</script>

<template>
  <div class="flex items-center justify-between gap-4">
    <h1 class="text-2xl font-semibold">API keys</h1>
    <Button @click="start">Create key</Button>
  </div>
  <p class="mt-1 text-sm text-muted-foreground">
    For programs that work in this library. A playback key can only create playback sessions; a full key also manages videos.
  </p>
  <div v-if="keys.length" class="panel mt-5 overflow-x-auto">
    <table class="table-list">
      <thead><tr><th>Name</th><th>Scope</th><th>Last used</th><th>State</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        <tr v-for="entry in keys" :key="entry.id" :class="{ 'opacity-60': entry.revokedAt }">
          <td><p class="font-medium">{{ entry.name }}</p><p class="font-mono text-xs text-muted-foreground">{{ entry.prefix }}…</p></td>
          <td>{{ entry.scope }}</td>
          <td class="whitespace-nowrap text-muted-foreground">{{ formatDate(entry.lastUsedAt) }}</td>
          <td class="whitespace-nowrap">{{ state(entry) }}</td>
          <td class="text-right"><Button v-if="!entry.revokedAt" size="sm" variant="ghost" :aria-label="`Revoke ${entry.name}`" @click="revoke(entry)">Revoke</Button></td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else class="mt-10 text-center text-sm text-muted-foreground">No API keys yet.</p>

  <AppDialog v-model:open="creating" title="Create an API key">
    <template v-if="key">
      <p class="mb-3 text-sm">Copy the key now. It is not shown again.</p>
      <SecretValue :value="key" label="API key" />
      <div class="mt-5 flex justify-end"><Button @click="creating = false">Done</Button></div>
    </template>
    <form v-else class="space-y-4" @submit.prevent="create">
      <div><label class="label" for="key-name">Name</label><input id="key-name" v-model="name" class="field" placeholder="LMS backend" required maxlength="200" /></div>
      <div>
        <label class="label" for="key-scope">Scope</label>
        <select id="key-scope" v-model="scope" class="field">
          <option value="playback">playback: create playback sessions only</option>
          <option value="full">full: manage videos and collections</option>
        </select>
      </div>
      <div>
        <label class="label" for="key-days">Expires</label>
        <select id="key-days" v-model="days" class="field">
          <option value="">Never</option><option value="30">In 30 days</option><option value="90">In 90 days</option><option value="365">In one year</option>
        </select>
      </div>
      <div class="flex justify-end gap-2"><Button variant="outline" @click="creating = false">Cancel</Button><Button type="submit">Create key</Button></div>
    </form>
  </AppDialog>
</template>
