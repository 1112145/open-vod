<script setup lang="ts">
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { type Language, language, LANGUAGES, setLanguage, t } from "@/lib/i18n";
</script>

<template>
  <NativeSelect :aria-label="t('Display in')" :model-value="language" @update:model-value="setLanguage($event as Language)">
    <NativeSelectOption v-for="(name, tag) in LANGUAGES" :key="tag" :value="tag" :lang="tag">{{ name }}</NativeSelectOption>
  </NativeSelect>
</template>
