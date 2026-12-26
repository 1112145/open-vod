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
import { t } from "@/lib/i18n";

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
    <FieldLabel :for="id">{{ t("Role") }}</FieldLabel>
    <NativeSelect :id="id" v-model="role">
      <NativeSelectOption value="editor">{{ t("editor of every library") }}</NativeSelectOption>
      <NativeSelectOption value="member">{{ t("only in some libraries") }}</NativeSelectOption>
      <NativeSelectOption value="owner">{{ t("owner of the whole instance") }}</NativeSelectOption>
    </NativeSelect>
  </Field>
  <FieldSet v-if="role === 'member'" class="gap-3">
    <FieldLegend variant="label">{{ t("Libraries") }}</FieldLegend>
    <div v-for="library in libraries" :key="library.id" class="flex items-center justify-between gap-3 text-sm">
      <span class="min-w-0 truncate">{{ library.name }}</span>
      <NativeSelect class="w-32" :aria-label="t('Role in {library}', { library: library.name })" :model-value="libraryRoles[library.slug] ?? ''" @update:model-value="setLibraryRole(library.slug, $event as LibraryRole | '')">
        <NativeSelectOption value="">{{ t("no access") }}</NativeSelectOption>
        <NativeSelectOption value="editor">{{ t("editor") }}</NativeSelectOption>
        <NativeSelectOption value="owner">{{ t("owner") }}</NativeSelectOption>
      </NativeSelect>
    </div>
    <FieldDescription>{{ t("The owner of a library also manages its settings, API keys and embed secret.") }}</FieldDescription>
  </FieldSet>
</template>
