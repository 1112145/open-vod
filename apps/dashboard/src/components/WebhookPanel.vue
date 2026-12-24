<script setup lang="ts">
import type { WebhookDelivery } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { attempt, confirmAction } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { useLibrary } from "@/lib/library";

const STATUS: Record<WebhookDelivery["status"], string> = {
  pending: "Waiting",
  delivered: "Delivered",
  failed: "Failed, will be tried again",
  exhausted: "Given up",
};

const { api } = useLibrary();
const url = ref("");
const savedUrl = ref<string | null>(null);
const secret = ref("");
const deliveries = ref<WebhookDelivery[]>([]);

const loadDeliveries = () =>
  attempt(async () => {
    deliveries.value = await api.library.webhookDeliveries({ limit: 10 });
  });

function show(next: string | null): void {
  savedUrl.value = next;
  url.value = next ?? "";
}
onMounted(() =>
  attempt(async () => {
    show((await api.library.webhook()).url);
    await loadDeliveries();
  }),
);

const save = () =>
  attempt(async () => {
    show((await api.library.setWebhook({ url: url.value.trim() || null })).url);
  }, "Webhook saved");
const reveal = () =>
  attempt(async () => {
    secret.value = await api.library.webhookSecret();
  });

async function replaceSecret(): Promise<void> {
  const confirmed = await confirmAction({
    title: "Replace the webhook secret?",
    text: "Webhooks are signed with the new one at once. Your server refuses them until it has the new secret; they are sent again for 24 hours.",
    action: "Replace secret",
  });
  if (!confirmed) return;
  await attempt(async () => {
    secret.value = await api.library.replaceWebhookSecret();
  }, "Webhook secret replaced");
}
</script>

<template>
  <section class="panel p-5" aria-labelledby="webhook-title">
    <h2 id="webhook-title" class="font-medium">Webhook</h2>
    <p class="hint !mt-1">Tells your server when a video is created, uploaded, processed, ready, failed or deleted.</p>
    <form class="mt-4" @submit.prevent="save">
      <label class="label" for="webhook-url">Address</label>
      <div class="flex gap-2">
        <input id="webhook-url" v-model="url" class="field" type="url" maxlength="2000" placeholder="https://learn.example.com/webhooks/open-vod" />
        <Button type="submit" variant="outline">Save webhook</Button>
      </div>
      <p class="hint">Leave it empty to turn webhooks off.</p>
    </form>

    <div v-if="savedUrl" class="mt-4">
      <template v-if="secret">
        <p class="label">Signing secret</p>
        <SecretValue :value="secret" label="Webhook secret" />
        <Button class="mt-3" variant="outline" size="sm" @click="replaceSecret">Replace secret</Button>
      </template>
      <Button v-else variant="outline" @click="reveal">Show webhook secret</Button>
      <p class="hint">Your server checks with it that a webhook really comes from here.</p>
    </div>

    <div v-if="deliveries.length > 0" class="mt-5">
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-medium">Latest deliveries</h3>
        <Button variant="outline" size="sm" @click="loadDeliveries">Refresh</Button>
      </div>
      <ul class="mt-2 divide-y text-sm">
        <li v-for="delivery in deliveries" :key="delivery.id" class="py-2" data-testid="webhook-delivery">
          <div class="flex flex-wrap justify-between gap-x-4">
            <code class="font-mono text-xs">{{ delivery.event }}</code>
            <span class="text-xs text-muted-foreground">{{ formatDate(delivery.createdAt) }}</span>
          </div>
          <p class="text-xs" :class="['failed', 'exhausted'].includes(delivery.status) ? 'text-destructive' : 'text-muted-foreground'">
            {{ STATUS[delivery.status] }}<template v-if="delivery.lastError">: {{ delivery.lastError }}</template>
          </p>
        </li>
      </ul>
    </div>
  </section>
</template>
