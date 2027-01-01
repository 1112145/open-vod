<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"

const props = defineProps<{
  class?: HTMLAttributes["class"]
}>()
</script>

<template>
  <h2
    data-slot="card-title"
    :class="cn('text-[1.1875rem] leading-snug font-bold', props.class)"
  >
    <slot />
  </h2>
</template>
