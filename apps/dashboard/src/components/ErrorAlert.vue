<script setup lang="ts">
import { CircleAlert } from "@lucide/vue";
import { Alert, AlertDescription } from "@/components/ui/alert";

defineProps<{ text: string }>();
</script>

<template>
  <Alert v-if="text" variant="destructive" class="border-destructive/40 bg-destructive/5">
    <CircleAlert />
    <AlertDescription>{{ text }}</AlertDescription>
  </Alert>
</template>
