<script setup lang="ts">
import type { SignInOptions, SignInResult, User } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import SecondStep from "@/components/SecondStep.vue";
import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";
import { user } from "@/lib/session";

const route = useRoute();
const router = useRouter();
const options = ref<SignInOptions | null>(null);
const email = ref("");
const password = ref("");
const busy = ref(false);
const forgot = ref<"no" | "asking" | "sent">("no");
const challenge = ref<Extract<SignInResult, { ticket: string }> | null>(null);

const PROVIDER_ERRORS: Record<string, string> = {
  no_role: "Your account has no access to this dashboard. Ask an administrator for a role.",
  not_invited: "Nobody has invited this account yet. Ask an owner to invite you.",
  email_not_verified: "Your sign-in provider has not verified your email address.",
  email_taken:
    "An account from another sign-in provider already uses your email address. Ask an owner to remove it, then sign in again.",
  provider_unavailable: "The sign-in provider cannot be reached. Try again later.",
};
const code = typeof route.query.error === "string" ? route.query.error : null;
const error = ref(code ? (PROVIDER_ERRORS[code] ?? "The sign-in did not work. Try again.") : "");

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
    <h1 class="text-xl font-semibold">Sign in to open-vod</h1>
    <p v-if="error" class="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-800" role="alert">{{ error }}</p>

    <section v-if="options?.needsFirstOwner" class="mt-4 rounded-md border p-3 text-sm" data-testid="first-owner">
      <h2 class="font-medium">This instance has no owner yet</h2>
      <template v-if="options.local">
        <p class="mt-2">Create the first owner on the server, then open the link it prints:</p>
        <pre class="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs">docker compose exec api \
  open-vod create-owner you@example.com</pre>
      </template>
      <p class="mt-2">
        <template v-if="options.firstOwnerFromProvider">
          {{ options.local ? "Or sign in below" : "Sign in below" }} with a provider account whose group is
          mapped to the role "owner".
        </template>
        <template v-else>
          {{ options.local ? "Or set up" : "Set up" }} an identity provider whose role mapping makes someone an owner
          (AUTH_&lt;NAME&gt;_ROLE_MAPPING), and sign in with it.
        </template>
      </p>
    </section>

    <template v-if="forgot !== 'no'">
      <p v-if="forgot === 'sent'" class="mt-5 text-sm" role="status">
        If someone with this email has a password here, a link to choose a new one is on its way. It works for 30 minutes.
      </p>
      <form v-else class="mt-5 space-y-4" @submit.prevent="askForLink">
        <div>
          <label class="label" for="forgot-email">Email</label>
          <input id="forgot-email" v-model="email" class="field" type="email" autocomplete="username" required />
        </div>
        <Button type="submit" class="w-full" :disabled="busy">Send a link</Button>
      </form>
      <Button variant="ghost" class="mt-2 w-full" @click="forgot = 'no'">Back to sign-in</Button>
    </template>

    <form v-else-if="options?.local && !options.needsFirstOwner" class="mt-5 space-y-4" @submit.prevent="submit">
      <div>
        <label class="label" for="email">Email</label>
        <input id="email" v-model="email" class="field" type="email" autocomplete="username" required />
      </div>
      <div>
        <label class="label" for="password">Password</label>
        <input id="password" v-model="password" class="field" type="password" autocomplete="current-password" required />
      </div>
      <Button type="submit" class="w-full" :disabled="busy">Sign in</Button>
      <Button v-if="options.passwordResetByEmail" variant="ghost" class="w-full" @click="forgot = 'asking'">Forgot your password?</Button>
    </form>

    <div v-if="options?.providers.length" class="mt-4 space-y-2">
      <p v-if="options.local && !options.needsFirstOwner" class="text-center text-xs text-muted-foreground">or</p>
      <Button
        v-for="provider in options.providers"
        :key="provider.name"
        as="a"
        variant="outline"
        class="w-full"
        :href="`${provider.signInUrl}?returnTo=${encodeURIComponent(returnTo)}`"
      >
        <img v-if="provider.icon?.startsWith('https://')" :src="provider.icon" alt="" class="size-4" />
        {{ provider.label }}
      </Button>
    </div>
  </template>
</template>
