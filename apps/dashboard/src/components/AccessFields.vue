<script setup lang="ts">
import type { LibraryRole, LibraryRoles, Role } from "@open-vod/sdk";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { libraries } from "@/lib/library";

const role = defineModel<Role>("role", { required: true });
const libraryRoles = defineModel<LibraryRoles>("libraryRoles", { required: true });
defineProps<{ id: string }>();

function setLibraryRole(slug: string, value: LibraryRole | ""): void {
  const { [slug]: _old, ...others } = libraryRoles.value;
  libraryRoles.value = value ? { ...others, [slug]: value } : others;
}
</script>

<template>
  <Field>
    <FieldLabel :for="id">Role</FieldLabel>
    <NativeSelect :id="id" v-model="role">
      <NativeSelectOption value="editor">editor of every library</NativeSelectOption>
      <NativeSelectOption value="member">only in some libraries</NativeSelectOption>
      <NativeSelectOption value="owner">owner of the whole instance</NativeSelectOption>
    </NativeSelect>
  </Field>
  <FieldSet v-if="role === 'member'" class="gap-3">
    <FieldLegend variant="label">Libraries</FieldLegend>
    <div v-for="library in libraries" :key="library.id" class="flex items-center justify-between gap-3 text-sm">
      <span class="min-w-0 truncate">{{ library.name }}</span>
      <NativeSelect class="w-32" :aria-label="`Role in ${library.name}`" :model-value="libraryRoles[library.slug] ?? ''" @update:model-value="setLibraryRole(library.slug, $event as LibraryRole | '')">
        <NativeSelectOption value="">no access</NativeSelectOption>
        <NativeSelectOption value="editor">editor</NativeSelectOption>
        <NativeSelectOption value="owner">owner</NativeSelectOption>
      </NativeSelect>
    </div>
    <FieldDescription>The owner of a library also manages its settings, API keys and embed secret.</FieldDescription>
  </FieldSet>
</template>
