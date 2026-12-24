<script setup lang="ts">
import type { TwoFactorSetup, User } from "@open-vod/sdk";
import { encode } from "uqr";
import { computed, ref } from "vue";
import RecoveryCodes from "@/components/RecoveryCodes.vue";
import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";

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
    <p class="text-sm">Scan this with an authenticator app, then enter the code it shows.</p>
    <!-- Always dark on white: many apps cannot read an inverted code. -->
    <svg :viewBox="`0 0 ${qr.size} ${qr.size}`" class="mx-auto size-48 rounded-md bg-white" shape-rendering="crispEdges" role="img" aria-label="QR code for your authenticator app">
      <path :d="qr.path" fill="#000" />
    </svg>
    <details class="text-sm text-muted-foreground">
      <summary class="cursor-pointer">Cannot scan it?</summary>
      <p class="mt-2">Type this key into the app:</p>
      <code class="mt-1 block break-all font-mono text-xs" data-testid="totp-secret">{{ setup.secret }}</code>
    </details>
    <div>
      <label class="label" for="new-code">Code from the app</label>
      <input id="new-code" v-model="code" class="field" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required />
    </div>
    <p v-if="error" class="rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert">{{ error }}</p>
    <Button type="submit" class="w-full" :disabled="busy">Turn on</Button>
  </form>
</template>
