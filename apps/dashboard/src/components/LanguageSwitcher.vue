<script setup lang="ts">
import { language, LANGUAGES, setLanguage, t } from "@/lib/i18n";
</script>

<template>
  <div class="flex flex-wrap gap-x-3 text-sm" role="group" :aria-label="t('Display in')">
    <button
      v-for="(name, tag) in LANGUAGES"
      :key="tag"
      type="button"
      class="min-h-7 opacity-80 not-aria-pressed:underline not-aria-pressed:underline-offset-2 aria-pressed:font-semibold aria-pressed:opacity-100"
      :lang="tag"
      :aria-pressed="language === tag"
      @click="setLanguage(tag)"
    >
      {{ name }}
    </button>
  </div>
</template>
