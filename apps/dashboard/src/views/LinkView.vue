<script setup lang="ts">
import type { LinkInfo, SignInResult, User } from "@open-vod/sdk";
import { computed, onMounted, ref } from "vue";
import { RouterLink, useRouter } from "vue-router";
import SecondStep from "@/components/SecondStep.vue";
import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";
import { user } from "@/lib/session";

const MIN_PASSWORD_LENGTH = 12;

const router = useRouter();
// The part after # never reaches a server or its logs. Take it out of the address bar too.
const token = window.location.hash.slice(1);
const link = ref<LinkInfo | null>(null);
const localEnabled = ref(true);
const error = ref("");
const name = ref("");
const password = ref("");
const busy = ref(false);
const challenge = ref<Extract<SignInResult, { ticket: string }> | null>(null);

const title = computed(
  () =>
    ({ invite: "Welcome to open-vod", password_reset: "Choose a new password", one_time_sign_in: "Sign in" })[
      link.value?.kind ?? "invite"
    ],
);

onMounted(async () => {
  window.history.replaceState(window.history.state, "", window.location.pathname);
  try {
    [link.value, { local: localEnabled.value }] = await Promise.all([
      api.auth.inspectLink({ token }),
      api.auth.options(),
    ]);
  } catch (cause) {
    error.value = errorText(cause);
  }
});

async function enter(signedIn: User): Promise<void> {
  user.value = signedIn;
  await router.push("/");
}

async function submit(): Promise<void> {
  if (!link.value) return;
  busy.value = true;
  error.value = "";
  try {
    let result: SignInResult;
    if (link.value.kind === "one_time_sign_in") {
      result = { user: await api.auth.oneTimeSignIn({ token }) };
    } else if (link.value.kind === "password_reset") {
      result = await api.auth.resetPassword({ token, password: password.value });
    } else {
      result = await api.auth.acceptInvitation({
        token,
        password: password.value,
        name: name.value.trim() || undefined,
      });
    }
    if (result.twoFactor) challenge.value = result;
    else await enter(result.user);
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SecondStep v-if="challenge" :challenge="challenge" @done="enter" />
  <template v-else>
    <h1 class="text-xl font-semibold">{{ link ? title : "open-vod" }}</h1>
    <p v-if="error" class="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert">{{ error }}</p>
    <template v-if="link">
      <p class="mt-2 text-sm text-muted-foreground">
        <template v-if="link.kind === 'invite'">You are invited as {{ link.role === "member" ? "a" : "an" }} {{ link.role }}: {{ link.email }}</template>
        <template v-else>{{ link.email }}</template>
      </p>
      <p v-if="link.kind === 'invite' && !localEnabled" class="mt-4 text-sm">
        <RouterLink class="underline" to="/sign-in">Sign in</RouterLink> with a provider account that uses this email
        address.
      </p>
      <form v-else class="mt-5 space-y-4" @submit.prevent="submit">
        <input class="hidden" type="email" autocomplete="username" :value="link.email" readonly tabindex="-1" />
        <div v-if="link.kind === 'invite'">
          <label class="label" for="name">Your name (optional)</label>
          <input id="name" v-model="name" class="field" autocomplete="name" maxlength="200" />
        </div>
        <div v-if="link.kind !== 'one_time_sign_in'">
          <label class="label" for="password">Password</label>
          <input
            id="password"
            v-model="password"
            class="field"
            type="password"
            autocomplete="new-password"
            required
          />
          <p class="hint">At least {{ MIN_PASSWORD_LENGTH }} characters. A few random words work well.</p>
        </div>
        <Button type="submit" class="w-full" :disabled="busy">
          {{ link.kind === "one_time_sign_in" ? "Sign in" : "Save password and sign in" }}
        </Button>
      </form>
    </template>
    <p v-else-if="error" class="mt-4 text-sm"><RouterLink class="underline" to="/sign-in">Go to sign-in</RouterLink></p>
  </template>
</template>
