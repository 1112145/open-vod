<script setup lang="ts">
import type { SignInResult, TwoFactorSetup as Setup, User } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import ErrorAlert from "@/components/ErrorAlert.vue";
import TwoFactorSetup from "@/components/TwoFactorSetup.vue";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";

const props = defineProps<{ challenge: Extract<SignInResult, { ticket: string }> }>();
const emit = defineEmits<{ done: [user: User] }>();

const setup = ref<Setup | null>(null);
const code = ref("");
const error = ref("");
const busy = ref(false);

onMounted(async () => {
  if (props.challenge.twoFactor !== "setup") return;
  try {
    setup.value = await api.auth.beginTwoFactorSetup({ ticket: props.challenge.ticket });
  } catch (cause) {
    error.value = errorText(cause);
  }
});

async function verify(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    emit(
      "done",
      await api.auth.verifyTwoFactor({ ticket: props.challenge.ticket, code: code.value }),
    );
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <h1 class="text-xl font-semibold">{{ challenge.twoFactor === "setup" ? t("Set up two-factor authentication") : t("Enter your code") }}</h1>
  <ErrorAlert class="mt-4" :text="error" />
  <div v-if="challenge.twoFactor === 'setup'" class="mt-4">
    <p class="mb-4 text-sm text-muted-foreground">{{ t("An owner requires it for everyone who signs in with a password.") }}</p>
    <TwoFactorSetup v-if="setup" :setup="setup" :ticket="challenge.ticket" @done="emit('done', $event)" />
  </div>
  <form v-else class="mt-6" @submit.prevent="verify">
    <FieldGroup>
      <Field>
        <FieldLabel for="code">{{ t("Code from your authenticator app") }}</FieldLabel>
        <Input id="code" v-model="code" autocomplete="one-time-code" maxlength="40" autofocus required />
        <FieldDescription>{{ t("Without your device, use one of your recovery codes. If you have none left, ask an owner.") }}</FieldDescription>
      </Field>
      <Button type="submit" :disabled="busy">{{ t("Sign in") }}</Button>
    </FieldGroup>
  </form>
</template>
