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
import { type Message, t } from "@/lib/i18n";

type Task = "enable" | "renew" | "disable";
const TITLES: Record<Task, Message> = {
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
  } else if (await attempt(() => api.auth.disableTwoFactor(body), t("Two-factor authentication is off"))) {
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
      <CardTitle>{{ t("Two-factor authentication") }}</CardTitle>
      <CardDescription>
        <template v-if="user?.twoFactorEnabled">{{ t("On. Signing in with your password also needs a code from your authenticator app.") }}</template>
        <template v-else>{{ t("Off. With it, someone who learns your password still cannot sign in.") }}</template>
      </CardDescription>
    </CardHeader>
    <CardFooter class="flex-wrap gap-2">
      <template v-if="user?.twoFactorEnabled">
        <Button variant="outline" @click="start('renew')">{{ t("New recovery codes") }}</Button>
        <Button variant="outline" @click="start('disable')">{{ t("Turn off") }}</Button>
      </template>
      <Button v-else @click="start('enable')">{{ t("Set up") }}</Button>
    </CardFooter>
  </Card>
  <AppDialog v-model:open="open" :title="t(TITLES[task])">
    <TwoFactorSetup v-if="setup" :setup="setup" @done="enabled" />
    <RecoveryCodes v-else-if="codes" :codes="codes" @done="open = false" />
    <form v-else @submit.prevent="confirm">
      <FieldGroup>
        <Field>
          <FieldLabel for="two-factor-password">{{ t("Your password") }}</FieldLabel>
          <Input id="two-factor-password" v-model="currentPassword" type="password" autocomplete="current-password" required />
          <FieldDescription v-if="task === 'renew'">{{ t("The old codes stop working.") }}</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="open = false">{{ t("Cancel") }}</Button>
          <Button type="submit">{{ t("Continue") }}</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
