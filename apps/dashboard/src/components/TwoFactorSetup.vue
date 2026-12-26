<script setup lang="ts">
import type { TwoFactorSetup, User } from "@open-vod/sdk";
import { encode } from "uqr";
import { computed, ref } from "vue";
import ErrorAlert from "@/components/ErrorAlert.vue";
import RecoveryCodes from "@/components/RecoveryCodes.vue";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";

const props = defineProps<{
  setup: TwoFactorSetup;
  /** From a sign-in that cannot go on without this. */
  ticket?: string;
}>();
const emit = defineEmits<{ done: [user: User] }>();

const code = ref("");
const error = ref("");
const busy = ref(false);
const result = ref<{ user: User; recoveryCodes: string[] } | null>(null);

const qr = computed(() => {
  const { data, size } = encode(props.setup.uri, { border: 4 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  return { path, size };
});

async function enable(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    result.value = await api.auth.enableTwoFactor({ ticket: props.ticket, code: code.value });
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <RecoveryCodes v-if="result" :codes="result.recoveryCodes" @done="emit('done', result.user)" />
  <form v-else class="space-y-4" @submit.prevent="enable">
    <p class="text-sm">{{ t("Scan this with an authenticator app, then enter the code it shows.") }}</p>
    <!-- Always dark on white: many apps cannot read an inverted code. -->
    <svg :viewBox="`0 0 ${qr.size} ${qr.size}`" class="mx-auto size-48 rounded-md bg-white" shape-rendering="crispEdges" role="img" :aria-label="t('QR code for your authenticator app')">
      <path :d="qr.path" fill="#000" />
    </svg>
    <details class="text-sm text-muted-foreground">
      <summary class="cursor-pointer">{{ t("Cannot scan it?") }}</summary>
      <p class="mt-2">{{ t("Type this key into the app:") }}</p>
      <code class="mt-1 block break-all font-mono text-xs" data-testid="totp-secret">{{ setup.secret }}</code>
    </details>
    <Field>
      <FieldLabel for="new-code">{{ t("Code from the app") }}</FieldLabel>
      <Input id="new-code" v-model="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required />
    </Field>
    <ErrorAlert :text="error" />
    <Button type="submit" class="w-full" :disabled="busy">{{ t("Turn on") }}</Button>
  </form>
</template>
