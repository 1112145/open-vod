<script setup lang="ts">
import type { Invitation, LibraryRoles, Role, User } from "@open-vod/sdk";
import { UserPlus } from "@lucide/vue";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import AccessFields from "@/components/AccessFields.vue";
import AppDialog from "@/components/AppDialog.vue";
import ListTable from "@/components/ListTable.vue";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { attempt, confirmAction } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { libraries } from "@/lib/library";
import { ROLES } from "@/lib/roles";
import { user as me } from "@/lib/session";
import { t } from "@/lib/i18n";

const router = useRouter();
const users = ref<User[]>([]);
const invitations = ref<Invitation[]>([]);
const inviting = ref(false);
const email = ref("");
const role = ref<Role>("editor");
const libraryRoles = ref<LibraryRoles>({});
const link = ref("");
const isChanging = ref(false);
const changing = ref<User>();
const requireTwoFactor = ref(false);

async function load(): Promise<void> {
  await attempt(async () => {
    ({ users: users.value, invitations: invitations.value } = await api.users.list());
    ({ requireTwoFactor: requireTwoFactor.value } = await api.instance.get());
  });
}
onMounted(load);

function startInvitation(): void {
  email.value = "";
  role.value = "editor";
  libraryRoles.value = {};
  link.value = "";
  inviting.value = true;
}
async function invite(): Promise<void> {
  await attempt(async () => {
    link.value = (
      await api.users.invite({
        email: email.value,
        role: role.value,
        libraryRoles: role.value === "member" ? libraryRoles.value : {},
      })
    ).link;
  });
  await load();
}

function startChange(user: User): void {
  role.value = user.role;
  libraryRoles.value = { ...user.libraryRoles };
  changing.value = user;
  isChanging.value = true;
}
function describe(user: User): string {
  if (user.role !== "member") return t(ROLES[user.role]);
  const name = (slug: string): string =>
    libraries.value.find((library) => library.slug === slug)?.name ?? slug;
  const roles = Object.entries(user.libraryRoles).map(([slug, own]) => t("{role} of {library}", { role: t(own), library: name(slug) }));
  return roles.join(", ") || t("no access");
}
async function changeRole(): Promise<void> {
  const user = changing.value!;
  const roles = role.value === "member" ? libraryRoles.value : {};
  if (!(await attempt(() => api.users.update(user.id, { role: role.value, libraryRoles: roles }), t("Role changed")))) return;
  isChanging.value = false;
  if (user.id === me.value?.id) {
    // Someone who is no longer an owner has no business on this page.
    me.value = await api.auth.session();
    if (me.value.role !== "owner") return void router.push("/");
  }
  await load();
}

async function remove(user: User): Promise<void> {
  const confirmed = await confirmAction({
    title: t("Remove {name}?", { name: user.email }),
    text: t("They are signed out everywhere at once. Their videos stay."),
    action: t("Remove user"),
  });
  if (!confirmed || !(await attempt(() => api.users.remove(user.id), t("User removed")))) return;
  if (user.id === me.value?.id) {
    me.value = null;
    await router.push("/sign-in");
  } else await load();
}

async function resetTwoFactor(user: User): Promise<void> {
  const confirmed = await confirmAction({
    title: t("Reset two-factor authentication of {name}?", { name: user.email }),
    text: t("For someone who lost their device. They are signed out everywhere and can sign in with their password alone. Make sure that it is really them who asks."),
    action: t("Reset"),
  });
  if (confirmed) await attempt(() => api.users.resetTwoFactor(user.id), t("Two-factor authentication reset"));
  await load();
}

async function changeRequirement(required: boolean): Promise<void> {
  const confirmed =
    !required ||
    (await confirmAction({
      title: t("Require two-factor authentication?"),
      text: t("Everyone who signs in with a password and has not set it up is signed out, and sets it up at their next sign-in."),
      action: t("Require it"),
    }));
  if (confirmed) {
    await attempt(() => api.instance.update({ requireTwoFactor: required }), t("Setting saved"));
  }
  await load();
}

async function revoke(invitation: Invitation): Promise<void> {
  await attempt(() => api.users.revokeInvitation(invitation.id), t("Invitation withdrawn"));
  await load();
}
</script>

<template>
  <div class="flex items-center justify-between gap-4">
    <h1 class="page-title">{{ t("Users") }}</h1>
    <Button @click="startInvitation"><UserPlus /> {{ t("Add user") }}</Button>
  </div>
  <p class="mt-1 text-sm text-muted-foreground">
    {{ t("Editors manage videos and collections. Owners also manage users, API keys and settings. Both can be limited to some libraries.") }}
  </p>
  <ListTable class="mt-5">
    <TableHeader>
      <TableRow>
        <TableHead>{{ t("User") }}</TableHead>
        <TableHead>{{ t("Role") }}</TableHead>
        <TableHead>{{ t("Two-factor") }}</TableHead>
        <TableHead>{{ t("Last sign-in") }}</TableHead>
        <TableHead><span class="sr-only">{{ t("Actions") }}</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="user in users" :key="user.id" data-testid="user-row">
        <TableCell>
          <p class="font-medium">{{ user.email }}</p>
          <p v-if="user.name" class="text-xs text-muted-foreground">{{ user.name }}</p>
        </TableCell>
        <TableCell class="whitespace-normal">
          {{ describe(user) }}
          <p v-if="user.roleManagedBy" class="text-xs text-muted-foreground">{{ t("managed by {provider}", { provider: user.roleManagedBy }) }}</p>
          <Button v-else size="sm" variant="ghost" :aria-label="t('Change the role of {name}', { name: user.email })" @click="startChange(user)">{{ t("Change") }}</Button>
        </TableCell>
        <TableCell class="text-muted-foreground">
          <template v-if="user.twoFactorEnabled">{{ t("On") }} <Button v-if="user.id !== me?.id" size="sm" variant="ghost" :aria-label="t('Reset two-factor of {name}', { name: user.email })" @click="resetTwoFactor(user)">{{ t("Reset") }}</Button></template>
          <template v-else>{{ user.hasPassword ? t("Off") : "–" }}</template>
        </TableCell>
        <TableCell class="text-muted-foreground">{{ formatDate(user.lastSignInAt) }}</TableCell>
        <TableCell class="text-right"><Button size="sm" variant="ghost" :aria-label="t('Remove {name}', { name: user.email })" @click="remove(user)">{{ t("Remove") }}</Button></TableCell>
      </TableRow>
    </TableBody>
  </ListTable>

  <Field orientation="horizontal" class="mt-6">
    <Checkbox id="require-two-factor" :model-value="requireTwoFactor" @update:model-value="changeRequirement($event === true)" />
    <FieldContent>
      <FieldLabel for="require-two-factor">{{ t("Require two-factor authentication for everyone who signs in with a password") }}</FieldLabel>
      <FieldDescription>{{ t("People who sign in through an identity provider use the provider's own.") }}</FieldDescription>
    </FieldContent>
  </Field>

  <template v-if="invitations.length">
    <h2 class="mt-8 text-[1.1875rem] font-bold">{{ t("Open invitations") }}</h2>
    <ListTable class="mt-3">
      <TableHeader>
        <TableRow>
          <TableHead>{{ t("Email") }}</TableHead>
          <TableHead>{{ t("Role") }}</TableHead>
          <TableHead>{{ t("Valid until") }}</TableHead>
          <TableHead><span class="sr-only">{{ t("Actions") }}</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="invitation in invitations" :key="invitation.id">
          <TableCell class="font-medium">{{ invitation.email }}</TableCell>
          <TableCell>{{ t(ROLES[invitation.role]) }}</TableCell>
          <TableCell class="text-muted-foreground">{{ formatDate(invitation.expiresAt) }}</TableCell>
          <TableCell class="text-right"><Button size="sm" variant="ghost" @click="revoke(invitation)">{{ t("Withdraw") }}</Button></TableCell>
        </TableRow>
      </TableBody>
    </ListTable>
  </template>

  <AppDialog v-model:open="inviting" :title="t('Add a user')" :description="link ? t('Send this link to {email}. It works once, within 48 hours, and is shown only now.', { email }) : undefined">
    <template v-if="link">
      <SecretValue :value="link" :label="t('Invitation link')" />
      <DialogFooter><Button @click="inviting = false">{{ t("Done") }}</Button></DialogFooter>
    </template>
    <form v-else @submit.prevent="invite">
      <FieldGroup>
        <Field>
          <FieldLabel for="invite-email">{{ t("Email") }}</FieldLabel>
          <Input id="invite-email" v-model="email" type="email" required />
        </Field>
        <AccessFields id="invite-role" v-model:role="role" v-model:library-roles="libraryRoles" />
        <DialogFooter>
          <Button variant="outline" @click="inviting = false">{{ t("Cancel") }}</Button>
          <Button type="submit">{{ t("Create invitation") }}</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>

  <AppDialog v-model:open="isChanging" :title="t('Role of {name}', { name: changing?.email ?? '' })">
    <form @submit.prevent="changeRole">
      <FieldGroup>
        <AccessFields id="change-role" v-model:role="role" v-model:library-roles="libraryRoles" />
        <DialogFooter>
          <Button variant="outline" @click="isChanging = false">{{ t("Cancel") }}</Button>
          <Button type="submit">{{ t("Save") }}</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
