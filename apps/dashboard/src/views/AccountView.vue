<script setup lang="ts">
import { Info } from "@lucide/vue";
import { ref } from "vue";
import TwoFactorPanel from "@/components/TwoFactorPanel.vue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { libraries } from "@/lib/library";
import { ROLES } from "@/lib/roles";
import { user } from "@/lib/session";
import { t } from "@/lib/i18n";

const currentPassword = ref("");
const newPassword = ref("");

async function change(): Promise<void> {
  const body = { currentPassword: currentPassword.value, newPassword: newPassword.value };
  const done = await attempt(
    () => api.auth.changePassword(body),
    t("Password changed. Other browsers are signed out"),
  );
  if (done) currentPassword.value = newPassword.value = "";
}
</script>

<template>
  <h1 class="text-2xl font-semibold">{{ t("Your account") }}</h1>
  <p class="mt-1 text-sm text-muted-foreground">
    {{ user?.email }}<template v-if="user">, {{ t(ROLES[user.role]) }}</template><template v-if="user?.roleManagedBy"> ({{ t("managed by {provider}", { provider: user.roleManagedBy }) }})</template>
  </p>
  <div class="mt-5 max-w-md space-y-6">
    <Alert v-if="!libraries.length">
      <Info />
      <AlertDescription>{{ t("You have no access to a library yet. Ask an owner to give you a role in one.") }}</AlertDescription>
    </Alert>
    <template v-if="user?.hasPassword">
      <form @submit.prevent="change">
        <input class="hidden" type="email" autocomplete="username" :value="user.email" readonly tabindex="-1" />
        <Card>
          <CardHeader><CardTitle>{{ t("Change password") }}</CardTitle></CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel for="current">{{ t("Current password") }}</FieldLabel>
                <Input id="current" v-model="currentPassword" type="password" autocomplete="current-password" required />
              </Field>
              <Field>
                <FieldLabel for="new">{{ t("New password") }}</FieldLabel>
                <Input id="new" v-model="newPassword" type="password" autocomplete="new-password" required />
                <FieldDescription>{{ t("At least 12 characters. You stay signed in here and are signed out everywhere else.") }}</FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter><Button type="submit">{{ t("Change password") }}</Button></CardFooter>
        </Card>
      </form>
      <TwoFactorPanel />
    </template>
  </div>
</template>
