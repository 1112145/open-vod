<script setup lang="ts">
import type { Invitation, LibraryRoles, Role, User } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import AccessFields from "@/components/AccessFields.vue";
import SecretValue from "@/components/SecretValue.vue";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt, confirmAction } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { libraries } from "@/lib/library";
import { user as me } from "@/lib/session";

const router = useRouter();
const users = ref<User[]>([]);
const invitations = ref<Invitation[]>([]);
const inviting = ref(false);
const email = ref("");
const role = ref<Role>("editor");
const libraryRoles = ref<LibraryRoles>({});
const link = ref("");
const changing = ref<User | null>(null);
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
}
function describe(user: User): string {
  if (user.role !== "member") return user.role;
  const name = (slug: string): string =>
    libraries.value.find((library) => library.slug === slug)?.name ?? slug;
  const roles = Object.entries(user.libraryRoles).map(([slug, own]) => `${own} of ${name(slug)}`);
  return roles.join(", ") || "no access";
}
async function changeRole(): Promise<void> {
  const user = changing.value!;
  const roles = role.value === "member" ? libraryRoles.value : {};
  if (!(await attempt(() => api.users.update(user.id, { role: role.value, libraryRoles: roles }), "Role changed"))) return;
  changing.value = null;
  if (user.id === me.value?.id) {
    // Someone who is no longer an owner has no business on this page.
    me.value = await api.auth.session();
    if (me.value.role !== "owner") return void router.push("/");
  }
  await load();
}

async function remove(user: User): Promise<void> {
  const confirmed = await confirmAction({
    title: `Remove ${user.email}?`,
    text: "They are signed out everywhere at once. Their videos stay.",
    action: "Remove user",
  });
  if (!confirmed || !(await attempt(() => api.users.remove(user.id), "User removed"))) return;
  if (user.id === me.value?.id) {
    me.value = null;
    await router.push("/sign-in");
  } else await load();
}

async function resetTwoFactor(user: User): Promise<void> {
  const confirmed = await confirmAction({
    title: `Reset two-factor authentication of ${user.email}?`,
    text: "For someone who lost their device. They are signed out everywhere and can sign in with their password alone. Make sure that it is really them who asks.",
    action: "Reset",
  });
  if (confirmed) await attempt(() => api.users.resetTwoFactor(user.id), "Two-factor authentication reset");
  await load();
}

async function changeRequirement(event: Event): Promise<void> {
  const required = (event.target as HTMLInputElement).checked;
  const confirmed =
    !required ||
    (await confirmAction({
      title: "Require two-factor authentication?",
      text: "Everyone who signs in with a password and has not set it up is signed out, and sets it up at their next sign-in.",
      action: "Require it",
    }));
  if (confirmed) {
    await attempt(() => api.instance.update({ requireTwoFactor: required }), "Setting saved");
  }
  // Shows what the server has, whatever happened.
  requireTwoFactor.value = required;
  await load();
}

async function revoke(invitation: Invitation): Promise<void> {
  await attempt(() => api.users.revokeInvitation(invitation.id), "Invitation withdrawn");
  await load();
}
</script>

<template>
  <div class="flex items-center justify-between gap-4">
    <h1 class="text-2xl font-semibold">Users</h1>
    <Button @click="startInvitation">Add user</Button>
  </div>
  <p class="mt-1 text-sm text-muted-foreground">
    Editors manage videos and collections. Owners also manage users, API keys and settings. Both can be limited to some libraries.
  </p>
  <div class="panel mt-5 overflow-x-auto">
    <table class="table-list">
      <thead><tr><th>User</th><th>Role</th><th>Two-factor</th><th>Last sign-in</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        <tr v-for="user in users" :key="user.id" data-testid="user-row">
          <td><p class="font-medium">{{ user.email }}</p><p v-if="user.name" class="text-xs text-muted-foreground">{{ user.name }}</p></td>
          <td>
            {{ describe(user) }}
            <p v-if="user.roleManagedBy" class="text-xs text-muted-foreground">managed by {{ user.roleManagedBy }}</p>
            <Button v-else size="sm" variant="ghost" :aria-label="`Change the role of ${user.email}`" @click="startChange(user)">Change</Button>
          </td>
          <td class="whitespace-nowrap text-muted-foreground">
            <template v-if="user.twoFactorEnabled">On <Button v-if="user.id !== me?.id" size="sm" variant="ghost" :aria-label="`Reset two-factor of ${user.email}`" @click="resetTwoFactor(user)">Reset</Button></template>
            <template v-else>{{ user.hasPassword ? "Off" : "–" }}</template>
          </td>
          <td class="whitespace-nowrap text-muted-foreground">{{ formatDate(user.lastSignInAt) }}</td>
          <td class="text-right"><Button size="sm" variant="ghost" :aria-label="`Remove ${user.email}`" @click="remove(user)">Remove</Button></td>
        </tr>
      </tbody>
    </table>
  </div>

  <label class="mt-4 flex items-start gap-2 text-sm">
    <input type="checkbox" class="mt-0.5" :checked="requireTwoFactor" @change="changeRequirement" />
    <span>Require two-factor authentication for everyone who signs in with a password
      <span class="block text-xs text-muted-foreground">People who sign in through an identity provider use the provider's own.</span></span>
  </label>

  <template v-if="invitations.length">
    <h2 class="mt-8 font-medium">Open invitations</h2>
    <div class="panel mt-3 overflow-x-auto">
      <table class="table-list">
        <thead><tr><th>Email</th><th>Role</th><th>Valid until</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>
          <tr v-for="invitation in invitations" :key="invitation.id">
            <td class="font-medium">{{ invitation.email }}</td><td>{{ invitation.role }}</td>
            <td class="whitespace-nowrap text-muted-foreground">{{ formatDate(invitation.expiresAt) }}</td>
            <td class="text-right"><Button size="sm" variant="ghost" @click="revoke(invitation)">Withdraw</Button></td>
          </tr>
        </tbody>
      </table>
    </div>
  </template>

  <AppDialog v-model:open="inviting" title="Add a user">
    <template v-if="link">
      <p class="mb-3 text-sm">Send this link to {{ email }}. It works once, within 48 hours, and is shown only now.</p>
      <SecretValue :value="link" label="Invitation link" />
      <div class="mt-5 flex justify-end"><Button @click="inviting = false">Done</Button></div>
    </template>
    <form v-else class="space-y-4" @submit.prevent="invite">
      <div><label class="label" for="invite-email">Email</label><input id="invite-email" v-model="email" class="field" type="email" required /></div>
      <AccessFields id="invite-role" v-model:role="role" v-model:library-roles="libraryRoles" />
      <div class="flex justify-end gap-2"><Button variant="outline" @click="inviting = false">Cancel</Button><Button type="submit">Create invitation</Button></div>
    </form>
  </AppDialog>

  <AppDialog :open="changing !== null" :title="`Role of ${changing?.email}`" @update:open="changing = null">
    <form class="space-y-4" @submit.prevent="changeRole">
      <AccessFields id="change-role" v-model:role="role" v-model:library-roles="libraryRoles" />
      <div class="flex justify-end gap-2"><Button variant="outline" @click="changing = null">Cancel</Button><Button type="submit">Save</Button></div>
    </form>
  </AppDialog>
</template>
