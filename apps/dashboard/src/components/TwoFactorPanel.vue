<script setup lang="ts">
import type { TwoFactorSetup as Setup, User } from "@open-vod/sdk";
import { ref } from "vue";
import RecoveryCodes from "@/components/RecoveryCodes.vue";
import TwoFactorSetup from "@/components/TwoFactorSetup.vue";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { user } from "@/lib/session";

type Task = "enable" | "renew" | "disable";
const TITLES: Record<Task, string> = {
  enable: "Turn on two-factor authentication",
  renew: "New recovery codes",
  disable: "Turn off two-factor authentication",
};

const task = ref<Task>("enable");
const open = ref(false);
const currentPassword = ref("");
const setup = ref<Setup | null>(null);
const codes = ref<string[] | null>(null);

function start(next: Task): void {
  task.value = next;
  currentPassword.value = "";
  setup.value = null;
  codes.value = null;
  open.value = true;
}

async function confirm(): Promise<void> {
  const body = { currentPassword: currentPassword.value };
  if (task.value === "enable") {
    await attempt(async () => {
      setup.value = await api.auth.beginTwoFactorSetup(body);
    });
  } else if (task.value === "renew") {
    await attempt(async () => {
      codes.value = await api.auth.renewRecoveryCodes(body);
    });
  } else if (await attempt(() => api.auth.disableTwoFactor(body), "Two-factor authentication is off")) {
    open.value = false;
    user.value = await api.auth.session();
  }
}

function enabled(updated: User): void {
  user.value = updated;
  open.value = false;
}
</script>

<template>
  <section class="panel mt-5 max-w-md p-5">
    <h2 class="font-medium">Two-factor authentication</h2>
    <p class="mt-1 text-sm text-muted-foreground">
      <template v-if="user?.twoFactorEnabled">On. Signing in with your password also needs a code from your authenticator app.</template>
      <template v-else>Off. With it, someone who learns your password still cannot sign in.</template>
    </p>
    <div class="mt-4 flex flex-wrap gap-2">
      <template v-if="user?.twoFactorEnabled">
        <Button variant="outline" @click="start('renew')">New recovery codes</Button>
        <Button variant="outline" @click="start('disable')">Turn off</Button>
      </template>
      <Button v-else @click="start('enable')">Set up</Button>
    </div>
    <AppDialog v-model:open="open" :title="TITLES[task]">
      <TwoFactorSetup v-if="setup" :setup="setup" @done="enabled" />
      <RecoveryCodes v-else-if="codes" :codes="codes" @done="open = false" />
      <form v-else class="space-y-4" @submit.prevent="confirm">
        <div>
          <label class="label" for="two-factor-password">Your password</label>
          <input id="two-factor-password" v-model="currentPassword" class="field" type="password" autocomplete="current-password" required />
          <p v-if="task === 'renew'" class="hint">The old codes stop working.</p>
        </div>
        <div class="flex justify-end gap-2"><Button variant="outline" @click="open = false">Cancel</Button><Button type="submit">Continue</Button></div>
      </form>
    </AppDialog>
  </section>
</template>
