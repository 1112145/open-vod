<script setup lang="ts">
import { Copy } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/feedback";

defineProps<{ value: string; label: string }>();
</script>

<template>
  <div class="flex items-center gap-2">
    <input class="field font-mono text-xs" readonly :value="value" :aria-label="label" @focus="($event.target as HTMLInputElement).select()" />
    <Button variant="outline" size="sm" @click="copyText(value, label)"><Copy class="size-4" /> Copy</Button>
  </div>
</template>
