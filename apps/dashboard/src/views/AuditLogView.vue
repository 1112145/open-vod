<script setup lang="ts">
import type { AuditAction, AuditEntry } from "@open-vod/sdk";
import { onMounted, reactive, ref } from "vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { formatDate } from "@/lib/format";

const ACTIONS: Record<AuditAction, string> = {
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

const show = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "none";
  if (Array.isArray(value)) return value.length ? value.map(show).join(", ") : "none";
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
  <h1 class="text-2xl font-semibold">Audit log</h1>
  <p class="mt-1 text-sm text-muted-foreground">Who did what in this instance, from where and when. Entries cannot be changed.</p>

  <form class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" @submit.prevent="load()">
    <div><label class="label" for="audit-person">User, key or video</label><input id="audit-person" v-model="filter.person" class="field" type="search" @change="load()" /></div>
    <div>
      <label class="label" for="audit-action">Action</label>
      <select id="audit-action" v-model="filter.action" class="field" @change="load()">
        <option value="">Everything</option>
        <option v-for="(label, action) in ACTIONS" :key="action" :value="action">{{ label }}</option>
      </select>
    </div>
    <div><label class="label" for="audit-from">From</label><input id="audit-from" v-model="filter.from" class="field" type="date" @change="load()" /></div>
    <div><label class="label" for="audit-to">To</label><input id="audit-to" v-model="filter.to" class="field" type="date" @change="load()" /></div>
  </form>

  <div v-if="entries.length" class="panel mt-5 overflow-x-auto">
    <table class="table-list">
      <thead><tr><th>When</th><th>Who</th><th>What</th><th>IP address</th></tr></thead>
      <tbody>
        <tr v-for="entry in entries" :key="entry.id" data-testid="audit-entry">
          <td class="whitespace-nowrap text-muted-foreground">{{ formatDate(entry.createdAt) }}</td>
          <td>
            <p class="break-all font-medium">{{ entry.actor.name }}</p>
            <p v-if="entry.actor.type === 'api_key'" class="text-xs text-muted-foreground">API key</p>
            <p v-else-if="entry.actor.type === 'unknown'" class="text-xs text-muted-foreground">not signed in</p>
          </td>
          <td>
            <p>{{ ACTIONS[entry.action] ?? entry.action }}<template v-if="entry.target">: <span class="break-all font-medium">{{ entry.target.name }}</span></template></p>
            <p v-if="entry.library" class="text-xs text-muted-foreground">in {{ entry.library.name }}</p>
            <p v-for="line in detailLines(entry.details)" :key="line" class="break-words text-xs text-muted-foreground">{{ line }}</p>
          </td>
          <td class="whitespace-nowrap font-mono text-xs">{{ entry.ipAddress ?? "–" }}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-else-if="loaded" class="mt-10 text-center text-sm text-muted-foreground">Nothing matches.</p>
  <div v-if="nextCursor" class="mt-4 text-center"><Button variant="outline" @click="load(nextCursor)">Show more</Button></div>
</template>
