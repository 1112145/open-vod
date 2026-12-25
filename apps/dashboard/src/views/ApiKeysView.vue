<script setup lang="ts">
import type { ApiKey, ApiKeyScope } from "@open-vod/sdk";
import { KeyRound, Plus } from "@lucide/vue";
import { onMounted, ref } from "vue";
import AppDialog from "@/components/AppDialog.vue";
import ListTable from "@/components/ListTable.vue";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { attempt, confirmAction } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { useLibrary } from "@/lib/library";

const DAY_MS = 86_400_000;
const { api } = useLibrary();
const keys = ref<ApiKey[]>([]);
const isLoaded = ref(false);
const creating = ref(false);
const name = ref("");
const scope = ref<ApiKeyScope>("playback");
const days = ref("");
const key = ref("");

async function load(): Promise<void> {
  await attempt(async () => {
    keys.value = await api.apiKeys.list();
    isLoaded.value = true;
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
    <Button @click="start"><Plus /> Create key</Button>
  </div>
  <p class="mt-1 text-sm text-muted-foreground">
    For programs that work in this library. A playback key can only create playback sessions; a full key also manages videos.
  </p>
  <ListTable v-if="keys.length" class="mt-5">
    <TableHeader>
      <TableRow>
        <TableHead>Name</TableHead>
        <TableHead>Scope</TableHead>
        <TableHead>Last used</TableHead>
        <TableHead>State</TableHead>
        <TableHead><span class="sr-only">Actions</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="entry in keys" :key="entry.id" :class="{ 'opacity-60': entry.revokedAt }">
        <TableCell>
          <p class="font-medium">{{ entry.name }}</p>
          <p class="font-mono text-xs text-muted-foreground">{{ entry.prefix }}…</p>
        </TableCell>
        <TableCell>{{ entry.scope }}</TableCell>
        <TableCell class="text-muted-foreground">{{ formatDate(entry.lastUsedAt) }}</TableCell>
        <TableCell>{{ state(entry) }}</TableCell>
        <TableCell class="text-right"><Button v-if="!entry.revokedAt" size="sm" variant="ghost" :aria-label="`Revoke ${entry.name}`" @click="revoke(entry)">Revoke</Button></TableCell>
      </TableRow>
    </TableBody>
  </ListTable>
  <Empty v-else-if="isLoaded" class="mt-5 border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><KeyRound /></EmptyMedia>
      <EmptyTitle>No API keys yet</EmptyTitle>
    </EmptyHeader>
  </Empty>

  <AppDialog v-model:open="creating" title="Create an API key" :description="key ? 'Copy the key now. It is not shown again.' : undefined">
    <template v-if="key">
      <SecretValue :value="key" label="API key" />
      <DialogFooter><Button @click="creating = false">Done</Button></DialogFooter>
    </template>
    <form v-else @submit.prevent="create">
      <FieldGroup>
        <Field>
          <FieldLabel for="key-name">Name</FieldLabel>
          <Input id="key-name" v-model="name" placeholder="LMS backend" required maxlength="200" />
        </Field>
        <Field>
          <FieldLabel for="key-scope">Scope</FieldLabel>
          <NativeSelect id="key-scope" v-model="scope">
            <NativeSelectOption value="playback">playback: create playback sessions only</NativeSelectOption>
            <NativeSelectOption value="full">full: manage videos and collections</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel for="key-days">Expires</FieldLabel>
          <NativeSelect id="key-days" v-model="days">
            <NativeSelectOption value="">Never</NativeSelectOption>
            <NativeSelectOption value="30">In 30 days</NativeSelectOption>
            <NativeSelectOption value="90">In 90 days</NativeSelectOption>
            <NativeSelectOption value="365">In one year</NativeSelectOption>
          </NativeSelect>
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="creating = false">Cancel</Button>
          <Button type="submit">Create key</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
