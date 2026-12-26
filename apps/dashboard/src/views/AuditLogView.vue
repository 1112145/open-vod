<script setup lang="ts">
import type { AuditAction, AuditEntry } from "@open-vod/sdk";
import { Search } from "@lucide/vue";
import { onMounted, reactive, ref, watch } from "vue";
import ListTable from "@/components/ListTable.vue";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { type Message, t } from "@/lib/i18n";

const ACTIONS: Record<AuditAction, Message> = {
  signed_in: "Signed in",
  sign_in_failed: "Sign-in failed",
  password_changed: "Changed their password",
  password_link_created: "Created a password link",
  two_factor_enabled: "Turned on two-factor authentication",
  two_factor_disabled: "Turned off two-factor authentication",
  two_factor_reset: "Reset two-factor authentication",
  recovery_codes_renewed: "Made new recovery codes",
  instance_settings_changed: "Changed instance settings",
  sign_in_link_created: "Created a sign-in link",
  user_invited: "Invited a user",
  invitation_withdrawn: "Withdrew an invitation",
  user_added: "User added",
  user_role_changed: "Changed a role",
  user_removed: "Removed a user",
  api_key_created: "Created an API key",
  api_key_revoked: "Revoked an API key",
  library_created: "Created a library",
  library_changed: "Changed library settings",
  library_deleted: "Deleted a library",
  embed_secret_shown: "Looked at embed secrets",
  embed_secret_added: "Added an embed secret",
  embed_secret_retired: "Retired an embed secret",
  webhook_changed: "Changed the webhook",
  webhook_secret_shown: "Looked at the webhook secret",
  webhook_secret_replaced: "Replaced the webhook secret",
  video_deleted: "Deleted a video",
};

const entries = ref<AuditEntry[]>([]);
const nextCursor = ref<string | null>(null);
const loaded = ref(false);
const filter = reactive({ person: "", action: "" as AuditAction | "", from: "", to: "" });

/** The start of a day where the reader is, some days later. */
function startOfDay(day: string, daysLater = 0): string | undefined {
  if (!day) return undefined;
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + daysLater);
  return date.toISOString();
}

let latest = 0;
async function load(cursor?: string): Promise<void> {
  const request = ++latest;
  await attempt(async () => {
    const page = await api.auditLog.list({
      person: filter.person.trim() || undefined,
      action: filter.action || undefined,
      from: startOfDay(filter.from),
      to: startOfDay(filter.to, 1),
      cursor,
    });
    // An answer to an older filter may arrive late.
    if (request !== latest) return;
    entries.value = cursor ? [...entries.value, ...page.entries] : page.entries;
    nextCursor.value = page.nextCursor;
    loaded.value = true;
  });
}
onMounted(() => load());

watch(() => [filter.action, filter.from, filter.to], () => void load());
let typing: ReturnType<typeof setTimeout> | undefined;
watch(
  () => filter.person,
  () => {
    clearTimeout(typing);
    typing = setTimeout(() => void load(), 250);
  },
);

const show = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return t("none");
  if (Array.isArray(value)) return value.length ? value.map(show).join(", ") : t("none");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};
function detailLines(details: Record<string, unknown>): string[] {
  return Object.entries(details).map(([name, value]) => {
    const label = name.replace(/([A-Z])/g, " $1").toLowerCase();
    if (value !== null && typeof value === "object" && "from" in value && "to" in value) {
      return `${label}: ${show(value.from)} → ${show(value.to)}`;
    }
    return `${label}: ${show(value)}`;
  });
}
</script>

<template>
  <h1 class="text-2xl font-semibold">{{ t("Audit log") }}</h1>
  <p class="mt-1 text-sm text-muted-foreground">{{ t("Who did what in this instance, from where and when. Entries cannot be changed.") }}</p>

  <form class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" @submit.prevent="load()">
    <Field>
      <FieldLabel for="audit-person">{{ t("User, key or video") }}</FieldLabel>
      <Input id="audit-person" v-model="filter.person" type="search" />
    </Field>
    <Field>
      <FieldLabel for="audit-action">{{ t("Action") }}</FieldLabel>
      <NativeSelect id="audit-action" v-model="filter.action">
        <NativeSelectOption value="">{{ t("Everything") }}</NativeSelectOption>
        <NativeSelectOption v-for="(label, action) in ACTIONS" :key="action" :value="action">{{ t(label) }}</NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field>
      <FieldLabel for="audit-from">{{ t("From") }}</FieldLabel>
      <Input id="audit-from" v-model="filter.from" type="date" />
    </Field>
    <Field>
      <FieldLabel for="audit-to">{{ t("To") }}</FieldLabel>
      <Input id="audit-to" v-model="filter.to" type="date" />
    </Field>
  </form>

  <ListTable v-if="entries.length" class="mt-5">
    <TableHeader>
      <TableRow>
        <TableHead>{{ t("When") }}</TableHead>
        <TableHead>{{ t("Who") }}</TableHead>
        <TableHead>{{ t("What") }}</TableHead>
        <TableHead>{{ t("IP address") }}</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="entry in entries" :key="entry.id" data-testid="audit-entry">
        <TableCell class="text-muted-foreground">{{ formatDate(entry.createdAt) }}</TableCell>
        <TableCell class="min-w-48 whitespace-normal">
          <p class="break-all font-medium">{{ entry.actor.name }}</p>
          <p v-if="entry.actor.type === 'api_key'" class="text-xs text-muted-foreground">{{ t("API key") }}</p>
          <p v-else-if="entry.actor.type === 'unknown'" class="text-xs text-muted-foreground">{{ t("not signed in") }}</p>
        </TableCell>
        <TableCell class="min-w-64 whitespace-normal">
          <p>{{ ACTIONS[entry.action] ? t(ACTIONS[entry.action]) : entry.action }}<template v-if="entry.target">: <span class="break-all font-medium">{{ entry.target.name }}</span></template></p>
          <p v-if="entry.library" class="text-xs text-muted-foreground">{{ t("in {place}", { place: entry.library.name }) }}</p>
          <p v-for="line in detailLines(entry.details)" :key="line" class="break-words text-xs text-muted-foreground">{{ line }}</p>
        </TableCell>
        <TableCell class="font-mono text-xs">{{ entry.ipAddress ?? "–" }}</TableCell>
      </TableRow>
    </TableBody>
  </ListTable>
  <Empty v-else-if="loaded" class="mt-5 border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><Search /></EmptyMedia>
      <EmptyTitle>{{ t("Nothing matches") }}</EmptyTitle>
    </EmptyHeader>
  </Empty>
  <div v-if="nextCursor" class="mt-4 text-center"><Button variant="outline" @click="load(nextCursor)">{{ t("Show more") }}</Button></div>
</template>
