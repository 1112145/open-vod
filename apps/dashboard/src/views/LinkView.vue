<script setup lang="ts">
import type { LinkInfo, SignInResult, User } from "@open-vod/sdk";
import { computed, onMounted, ref } from "vue";
import { RouterLink, useRouter } from "vue-router";
import ErrorAlert from "@/components/ErrorAlert.vue";
import SecondStep from "@/components/SecondStep.vue";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorText } from "@/lib/api";
import { user } from "@/lib/session";
import { Phrase, t } from "@/lib/i18n";

const MIN_PASSWORD_LENGTH = 12;
const INVITED_AS = {
  owner: "You are invited as an owner",
  editor: "You are invited as an editor",
  member: "You are invited as a member",
} as const;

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
    ({ invite: t("Welcome to open-vod"), password_reset: t("Choose a new password"), one_time_sign_in: t("Sign in") })[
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
    <ErrorAlert class="mt-4" :text="error" />
    <template v-if="link">
      <p class="mt-2 text-sm text-muted-foreground">
        <template v-if="link.kind === 'invite'">{{ t(INVITED_AS[link.role]) }}: {{ link.email }}</template>
        <template v-else>{{ link.email }}</template>
      </p>
      <p v-if="link.kind === 'invite' && !localEnabled" class="mt-4 text-sm">
        <Phrase text="{link} with a provider account that uses this email address."><template #link><RouterLink class="underline" to="/sign-in">{{ t("Sign in") }}</RouterLink></template></Phrase>
      </p>
      <form v-else class="mt-6" @submit.prevent="submit">
        <input class="hidden" type="email" autocomplete="username" :value="link.email" readonly tabindex="-1" />
        <FieldGroup class="gap-6">
          <Field v-if="link.kind === 'invite'">
            <FieldLabel for="name">{{ t("Your name (optional)") }}</FieldLabel>
            <Input id="name" v-model="name" autocomplete="name" maxlength="200" />
          </Field>
          <Field v-if="link.kind !== 'one_time_sign_in'">
            <FieldLabel for="password">{{ t("Password") }}</FieldLabel>
            <Input id="password" v-model="password" type="password" autocomplete="new-password" required />
            <FieldDescription>{{ t("At least {count} characters. A few random words work well.", { count: MIN_PASSWORD_LENGTH }) }}</FieldDescription>
          </Field>
          <Button type="submit" :disabled="busy">
            {{ link.kind === "one_time_sign_in" ? t("Sign in") : t("Save password and sign in") }}
          </Button>
        </FieldGroup>
      </form>
    </template>
    <p v-else-if="error" class="mt-4 text-sm"><RouterLink class="underline" to="/sign-in">{{ t("Go to sign-in") }}</RouterLink></p>
  </template>
</template>
