<script setup lang="ts">
import { Film } from "@lucide/vue";
import { OpenVodClient } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import { Button } from "@/components/ui/button";

const status = ref<"checking" | "ok" | "error">("checking");
const client = new OpenVodClient({ baseUrl: "" });

async function checkHealth(): Promise<void> {
  status.value = "checking";
  try {
    const res = await client.health();
    status.value = res.status === "ok" ? "ok" : "error";
  } catch {
    status.value = "error";
  }
}

onMounted(() => {
  void checkHealth();
});
</script>

<template>
  <main class="flex min-h-screen items-center justify-center p-6">
    <div class="w-full max-w-md rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
      <div class="flex items-center gap-3">
        <Film class="h-6 w-6" />
        <h1 class="text-xl font-semibold">open-vod</h1>
      </div>
      <p class="mt-2 text-sm text-muted-foreground">
        Dashboard scaffold (Vue 3 + shadcn-vue). API health:
        <span class="font-medium text-foreground">{{ status }}</span>
      </p>
      <div class="mt-4">
        <Button size="sm" @click="checkHealth">Check API</Button>
      </div>
    </div>
  </main>
</template>
