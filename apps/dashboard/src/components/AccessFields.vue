<script setup lang="ts">
import type { LibraryRole, LibraryRoles, Role } from "@open-vod/sdk";
import { libraries } from "@/lib/library";

const role = defineModel<Role>("role", { required: true });
const libraryRoles = defineModel<LibraryRoles>("libraryRoles", { required: true });
defineProps<{ id: string }>();

function setLibraryRole(slug: string, event: Event): void {
  const value = (event.target as HTMLSelectElement).value as LibraryRole | "";
  const { [slug]: _old, ...others } = libraryRoles.value;
  libraryRoles.value = value ? { ...others, [slug]: value } : others;
}
</script>

<template>
  <div>
    <label class="label" :for="id">Role</label>
    <select :id="id" v-model="role" class="field">
      <option value="editor">editor of every library</option>
      <option value="member">only in some libraries</option>
      <option value="owner">owner of the whole instance</option>
    </select>
  </div>
  <fieldset v-if="role === 'member'" class="space-y-2">
    <legend class="label">Libraries</legend>
    <div v-for="library in libraries" :key="library.id" class="flex items-center justify-between gap-3 text-sm">
      <span class="min-w-0 truncate">{{ library.name }}</span>
      <select class="field !w-32" :aria-label="`Role in ${library.name}`" :value="libraryRoles[library.slug] ?? ''" @change="setLibraryRole(library.slug, $event)">
        <option value="">no access</option><option value="editor">editor</option><option value="owner">owner</option>
      </select>
    </div>
    <p class="hint">The owner of a library also manages its settings, API keys and embed secret.</p>
  </fieldset>
</template>
