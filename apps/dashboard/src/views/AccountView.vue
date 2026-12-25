<script setup lang="ts">
import { ref } from "vue";
import TwoFactorPanel from "@/components/TwoFactorPanel.vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { libraries } from "@/lib/library";
import { user } from "@/lib/session";

const currentPassword = ref("");
const newPassword = ref("");

async function change(): Promise<void> {
  const body = { currentPassword: currentPassword.value, newPassword: newPassword.value };
  const done = await attempt(
    () => api.auth.changePassword(body),
    "Password changed. Other browsers are signed out",
  );
  if (done) currentPassword.value = newPassword.value = "";
}
</script>

<template>
  <h1 class="text-2xl font-semibold">Your account</h1>
  <p class="mt-1 text-sm text-muted-foreground">
    {{ user?.email }}, {{ user?.role }}<template v-if="user?.roleManagedBy"> (managed by {{ user.roleManagedBy }})</template>
  </p>
  <p v-if="!libraries.length" class="panel mt-5 max-w-md p-5 text-sm">You have no access to a library yet. Ask an owner to give you a role in one.</p>
  <form v-if="user?.hasPassword" class="panel mt-5 max-w-md space-y-4 p-5" @submit.prevent="change">
    <h2 class="font-medium">Change password</h2>
    <input class="hidden" type="email" autocomplete="username" :value="user.email" readonly tabindex="-1" />
    <div><label class="label" for="current">Current password</label><input id="current" v-model="currentPassword" class="field" type="password" autocomplete="current-password" required /></div>
    <div>
      <label class="label" for="new">New password</label>
      <input id="new" v-model="newPassword" class="field" type="password" autocomplete="new-password" required />
      <p class="hint">At least 12 characters. You stay signed in here and are signed out everywhere else.</p>
    </div>
    <Button type="submit">Change password</Button>
  </form>
  <TwoFactorPanel v-if="user?.hasPassword" />
</template>
