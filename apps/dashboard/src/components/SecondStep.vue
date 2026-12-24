<script setup lang="ts">
import type { SignInResult, TwoFactorSetup as Setup, User } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import TwoFactorSetup from "@/components/TwoFactorSetup.vue";
import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";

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
  <h1 class="text-xl font-semibold">{{ challenge.twoFactor === "setup" ? "Set up two-factor authentication" : "Enter your code" }}</h1>
  <p v-if="error" class="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert">{{ error }}</p>
  <div v-if="challenge.twoFactor === 'setup'" class="mt-4">
    <p class="mb-4 text-sm text-muted-foreground">An owner requires it for everyone who signs in with a password.</p>
    <TwoFactorSetup v-if="setup" :setup="setup" :ticket="challenge.ticket" @done="emit('done', $event)" />
  </div>
  <form v-else class="mt-5 space-y-4" @submit.prevent="verify">
    <div>
      <label class="label" for="code">Code from your authenticator app</label>
      <input id="code" v-model="code" class="field" autocomplete="one-time-code" maxlength="40" autofocus required />
      <p class="hint">Without your device, use one of your recovery codes. If you have none left, ask an owner.</p>
    </div>
    <Button type="submit" class="w-full" :disabled="busy">Sign in</Button>
  </form>
</template>
