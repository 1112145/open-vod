<script setup lang="ts">
import type { WebhookDelivery } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { attempt, confirmAction } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { useLibrary } from "@/lib/library";
import { type Message, t } from "@/lib/i18n";

// Not in the template: vue-tsc takes the // of an address there for a comment.
const EXAMPLE = "https://learn.example.com/webhooks/open-vod";
const STATUS: Record<WebhookDelivery["status"], Message> = {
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
  }, t("Webhook saved"));
const reveal = () =>
  attempt(async () => {
    secret.value = await api.library.webhookSecret();
  });

async function replaceSecret(): Promise<void> {
  const confirmed = await confirmAction({
    title: t("Replace the webhook secret?"),
    text: t("Webhooks are signed with the new one at once. Your server refuses them until it has the new secret; they are sent again for 24 hours."),
    action: t("Replace secret"),
  });
  if (!confirmed) return;
  await attempt(async () => {
    secret.value = await api.library.replaceWebhookSecret();
  }, t("Webhook secret replaced"));
}
</script>

<template>
  <section aria-labelledby="webhook-title">
    <Card>
      <CardHeader>
        <CardTitle id="webhook-title">{{ t("Webhook") }}</CardTitle>
        <CardDescription>{{ t("Tells your server when a video is created, uploaded, processed, ready, failed or deleted.") }}</CardDescription>
      </CardHeader>
      <CardContent class="space-y-6">
        <form @submit.prevent="save">
          <Field>
            <FieldLabel for="webhook-url">{{ t("Address") }}</FieldLabel>
            <div class="flex gap-2">
              <Input id="webhook-url" v-model="url" type="url" maxlength="2000" :placeholder="EXAMPLE" />
              <Button type="submit" variant="outline">{{ t("Save webhook") }}</Button>
            </div>
            <FieldDescription>{{ t("Leave it empty to turn webhooks off.") }}</FieldDescription>
          </Field>
        </form>

        <Field v-if="savedUrl">
          <template v-if="secret">
            <FieldTitle>{{ t("Signing secret") }}</FieldTitle>
            <SecretValue :value="secret" :label="t('Webhook secret')" />
            <div><Button variant="outline" size="sm" @click="replaceSecret">{{ t("Replace secret") }}</Button></div>
          </template>
          <div v-else><Button variant="outline" @click="reveal">{{ t("Show webhook secret") }}</Button></div>
          <FieldDescription>{{ t("Your server checks with it that a webhook really comes from here.") }}</FieldDescription>
        </Field>

        <div v-if="deliveries.length > 0">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-medium">{{ t("Latest deliveries") }}</h3>
            <Button variant="outline" size="sm" @click="loadDeliveries">{{ t("Refresh") }}</Button>
          </div>
          <ul class="mt-2 divide-y text-sm">
            <li v-for="delivery in deliveries" :key="delivery.id" class="py-2" data-testid="webhook-delivery">
              <div class="flex flex-wrap justify-between gap-x-4">
                <code class="font-mono text-xs">{{ delivery.event }}</code>
                <span class="text-xs text-muted-foreground">{{ formatDate(delivery.createdAt) }}</span>
              </div>
              <p class="text-xs" :class="['failed', 'exhausted'].includes(delivery.status) ? 'text-destructive' : 'text-muted-foreground'">
                {{ t(STATUS[delivery.status]) }}<template v-if="delivery.lastError">: {{ delivery.lastError }}</template>
              </p>
            </li>
          </ul>
        </div>
      </CardContent>
    </Card>
  </section>
</template>
