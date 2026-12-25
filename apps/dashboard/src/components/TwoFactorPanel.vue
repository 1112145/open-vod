<script setup lang="ts">
import type { TwoFactorSetup as Setup, User } from "@open-vod/sdk";
import { ref } from "vue";
import AppDialog from "@/components/AppDialog.vue";
import RecoveryCodes from "@/components/RecoveryCodes.vue";
import TwoFactorSetup from "@/components/TwoFactorSetup.vue";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
  <Card>
    <CardHeader>
      <CardTitle>Two-factor authentication</CardTitle>
      <CardDescription>
        <template v-if="user?.twoFactorEnabled">On. Signing in with your password also needs a code from your authenticator app.</template>
        <template v-else>Off. With it, someone who learns your password still cannot sign in.</template>
      </CardDescription>
    </CardHeader>
    <CardFooter class="flex-wrap gap-2">
      <template v-if="user?.twoFactorEnabled">
        <Button variant="outline" @click="start('renew')">New recovery codes</Button>
        <Button variant="outline" @click="start('disable')">Turn off</Button>
      </template>
      <Button v-else @click="start('enable')">Set up</Button>
    </CardFooter>
  </Card>
  <AppDialog v-model:open="open" :title="TITLES[task]">
    <TwoFactorSetup v-if="setup" :setup="setup" @done="enabled" />
    <RecoveryCodes v-else-if="codes" :codes="codes" @done="open = false" />
    <form v-else @submit.prevent="confirm">
      <FieldGroup>
        <Field>
          <FieldLabel for="two-factor-password">Your password</FieldLabel>
          <Input id="two-factor-password" v-model="currentPassword" type="password" autocomplete="current-password" required />
          <FieldDescription v-if="task === 'renew'">The old codes stop working.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="open = false">Cancel</Button>
          <Button type="submit">Continue</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
