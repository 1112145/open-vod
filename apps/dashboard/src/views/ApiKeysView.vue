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
import { t } from "@/lib/i18n";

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
    title: t('Revoke "{name}"?', { name: apiKey.name }),
    text: t("Programs that use this key stop working at once. This cannot be undone."),
    action: t("Revoke key"),
  });
  if (confirmed && (await attempt(() => api.apiKeys.revoke(apiKey.id), t("Key revoked")))) await load();
}
function state(apiKey: ApiKey): string {
  if (apiKey.revokedAt) return t("Revoked");
  if (!apiKey.expiresAt) return t("Active");
  return Date.parse(apiKey.expiresAt) <= Date.now() ? t("Expired") : t("Until {date}", { date: formatDate(apiKey.expiresAt) });
}
</script>

<template>
  <div class="flex items-center justify-between gap-4">
    <h1 class="text-2xl font-semibold">{{ t("API keys") }}</h1>
    <Button @click="start"><Plus /> {{ t("Create key") }}</Button>
  </div>
  <p class="mt-1 text-sm text-muted-foreground">
    {{ t("For programs that work in this library. A playback key can only create playback sessions; a full key also manages videos.") }}
  </p>
  <ListTable v-if="keys.length" class="mt-5">
    <TableHeader>
      <TableRow>
        <TableHead>{{ t("Name") }}</TableHead>
        <TableHead>{{ t("Scope") }}</TableHead>
        <TableHead>{{ t("Last used") }}</TableHead>
        <TableHead>{{ t("State") }}</TableHead>
        <TableHead><span class="sr-only">{{ t("Actions") }}</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="entry in keys" :key="entry.id" :class="{ 'opacity-60': entry.revokedAt }">
        <TableCell>
          <p class="font-medium">{{ entry.name }}</p>
          <p class="font-mono text-xs text-muted-foreground">{{ entry.prefix }}…</p>
        </TableCell>
        <TableCell>{{ t(entry.scope) }}</TableCell>
        <TableCell class="text-muted-foreground">{{ formatDate(entry.lastUsedAt) }}</TableCell>
        <TableCell>{{ state(entry) }}</TableCell>
        <TableCell class="text-right"><Button v-if="!entry.revokedAt" size="sm" variant="ghost" :aria-label="t('Revoke {name}', { name: entry.name })" @click="revoke(entry)">{{ t("Revoke") }}</Button></TableCell>
      </TableRow>
    </TableBody>
  </ListTable>
  <Empty v-else-if="isLoaded" class="mt-5 border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><KeyRound /></EmptyMedia>
      <EmptyTitle>{{ t("No API keys yet") }}</EmptyTitle>
    </EmptyHeader>
  </Empty>

  <AppDialog v-model:open="creating" :title="t('Create an API key')" :description="key ? t('Copy the key now. It is not shown again.') : undefined">
    <template v-if="key">
      <SecretValue :value="key" :label="t('API key')" />
      <DialogFooter><Button @click="creating = false">{{ t("Done") }}</Button></DialogFooter>
    </template>
    <form v-else @submit.prevent="create">
      <FieldGroup>
        <Field>
          <FieldLabel for="key-name">{{ t("Name") }}</FieldLabel>
          <Input id="key-name" v-model="name" placeholder="LMS backend" required maxlength="200" />
        </Field>
        <Field>
          <FieldLabel for="key-scope">{{ t("Scope") }}</FieldLabel>
          <NativeSelect id="key-scope" v-model="scope">
            <NativeSelectOption value="playback">{{ t("playback: create playback sessions only") }}</NativeSelectOption>
            <NativeSelectOption value="full">{{ t("full: manage videos and collections") }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel for="key-days">{{ t("Expires") }}</FieldLabel>
          <NativeSelect id="key-days" v-model="days">
            <NativeSelectOption value="">{{ t("Never") }}</NativeSelectOption>
            <NativeSelectOption value="30">{{ t("In 30 days") }}</NativeSelectOption>
            <NativeSelectOption value="90">{{ t("In 90 days") }}</NativeSelectOption>
            <NativeSelectOption value="365">{{ t("In one year") }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="creating = false">{{ t("Cancel") }}</Button>
          <Button type="submit">{{ t("Create key") }}</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
