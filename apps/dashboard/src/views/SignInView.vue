<script setup lang="ts">
import type { SignInOptions, SignInProvider, SignInResult, User } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import ErrorAlert from "@/components/ErrorAlert.vue";
import SecondStep from "@/components/SecondStep.vue";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorText } from "@/lib/api";
import { user } from "@/lib/session";
import { type Message, t } from "@/lib/i18n";

const ROLE_SETTING = "AUTH_<NAME>_ROLE_MAPPING";

const route = useRoute();
const router = useRouter();
const options = ref<SignInOptions | null>(null);
const email = ref("");
const password = ref("");
const busy = ref(false);
const forgot = ref<"no" | "asking" | "sent">("no");
const challenge = ref<Extract<SignInResult, { ticket: string }> | null>(null);

const PROVIDER_ERRORS: Record<string, Message> = {
  no_role: "Your account has no access to this dashboard. Ask an administrator for a role.",
  not_invited: "Nobody has invited this account yet. Ask an owner to invite you.",
  email_not_verified: "Your sign-in provider has not verified your email address.",
  email_taken:
    "An account from another sign-in provider already uses your email address. Ask an owner to remove it, then sign in again.",
  provider_unavailable: "The sign-in provider cannot be reached. Try again later.",
};
const code = typeof route.query.error === "string" ? route.query.error : null;
const error = ref(code ? t(PROVIDER_ERRORS[code] ?? "The sign-in did not work. Try again.") : "");

const raw = route.query.returnTo;
// Only paths of this site.
const returnTo = typeof raw === "string" && /^\/(?![/\\])/.test(raw) ? raw : "/";

onMounted(async () => {
  try {
    options.value = await api.auth.options();
  } catch (cause) {
    error.value = errorText(cause);
  }
});

function signInUrl(provider: SignInProvider): string {
  return `${provider.signInUrl}?returnTo=${encodeURIComponent(returnTo)}`;
}

async function enter(signedIn: User): Promise<void> {
  user.value = signedIn;
  await router.push(returnTo);
}

async function askForLink(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    await api.auth.forgotPassword({ email: email.value });
    forgot.value = "sent";
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    busy.value = false;
  }
}

async function submit(): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    const result = await api.auth.signIn({ email: email.value, password: password.value });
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
    <h1 class="page-title">{{ t("Sign in to open-vod") }}</h1>
    <ErrorAlert class="mt-4" :text="error" />

    <section v-if="options?.needsFirstOwner" class="mt-4 rounded-lg bg-card p-4 text-sm" data-testid="first-owner">
      <h2 class="font-medium">{{ t("This instance has no owner yet") }}</h2>
      <template v-if="options.local">
        <p class="mt-2">{{ t("Create the first owner on the server, then open the link it prints:") }}</p>
        <pre class="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs">docker compose exec api \
  open-vod create-owner you@example.com</pre>
      </template>
      <p class="mt-2">
        <template v-if="options.firstOwnerFromProvider">
          {{
            options.local
              ? t('Or sign in below with a provider account whose group is mapped to the role "owner".')
              : t('Sign in below with a provider account whose group is mapped to the role "owner".')
          }}
        </template>
        <template v-else>
          {{
            options.local
              ? t("Or set up an identity provider whose role mapping makes someone an owner ({setting}), and sign in with it.", { setting: ROLE_SETTING })
              : t("Set up an identity provider whose role mapping makes someone an owner ({setting}), and sign in with it.", { setting: ROLE_SETTING })
          }}
        </template>
      </p>
    </section>

    <template v-if="forgot !== 'no'">
      <p v-if="forgot === 'sent'" class="mt-5 text-sm" role="status">
        {{ t("If someone with this email has a password here, a link to choose a new one is on its way. It works for 30 minutes.") }}
      </p>
      <form v-else class="mt-6" @submit.prevent="askForLink">
        <FieldGroup>
          <Field>
            <FieldLabel for="forgot-email">{{ t("Email") }}</FieldLabel>
            <Input id="forgot-email" v-model="email" type="email" autocomplete="username" required />
          </Field>
          <Button type="submit" :disabled="busy">{{ t("Send a link") }}</Button>
        </FieldGroup>
      </form>
      <Button variant="ghost" class="mt-2 w-full" @click="forgot = 'no'">{{ t("Back to sign-in") }}</Button>
    </template>

    <form v-else-if="options?.local && !options.needsFirstOwner" class="mt-6" @submit.prevent="submit">
      <FieldGroup class="gap-6">
        <Field>
          <FieldLabel for="email">{{ t("Email") }}</FieldLabel>
          <Input id="email" v-model="email" type="email" autocomplete="username" required />
        </Field>
        <Field>
          <FieldLabel for="password">{{ t("Password") }}</FieldLabel>
          <Input id="password" v-model="password" type="password" autocomplete="current-password" required />
        </Field>
        <Field>
          <Button type="submit" :disabled="busy">{{ t("Sign in") }}</Button>
          <Button v-if="options.passwordResetByEmail" variant="ghost" @click="forgot = 'asking'">{{ t("Forgot your password?") }}</Button>
        </Field>
      </FieldGroup>
    </form>

    <div v-if="options?.providers.length" class="mt-4 space-y-2">
      <p v-if="options.local && !options.needsFirstOwner" class="text-center text-xs text-muted-foreground">{{ t("or") }}</p>
      <template v-for="provider in options.providers" :key="provider.name">
        <Button as="a" variant="outline" class="w-full" :href="signInUrl(provider)">
          <img v-if="provider.icon?.startsWith('https://')" :src="provider.icon" alt="" class="size-4" />
          {{ provider.label }}
        </Button>
        <!-- The provider may still know the last person, and lets them in again without asking. -->
        <Button v-if="provider.driver === 'openid'" as="a" variant="outline" class="w-full" :href="`${signInUrl(provider)}&prompt=login`">
          {{ t("Sign in with another account") }}
        </Button>
      </template>
    </div>
  </template>
</template>
