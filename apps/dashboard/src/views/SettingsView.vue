<script setup lang="ts">
import type { EmbedSecret, Library, RenditionName } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import PlayerThemePanel from "@/components/PlayerThemePanel.vue";
import SecretValue from "@/components/SecretValue.vue";
import WebhookPanel from "@/components/WebhookPanel.vue";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api as instanceApi } from "@/lib/api";
import { attempt, confirmAction, copyText } from "@/lib/feedback";
import { libraries, useLibrary } from "@/lib/library";

// Not in the template: vue-tsc takes the // of an address there for a comment.
const EXAMPLE_ORIGIN = "https://learn.example.com";
const RENDITIONS: readonly RenditionName[] = ["360p", "480p", "720p", "1080p"];
const router = useRouter();
const { slug, api } = useLibrary();

const library = ref<Library | null>(null);
const name = ref("");
const origins = ref("");
const watermark = ref(true);
const strictMode = ref(false);
const renditions = ref<RenditionName[]>([]);
/** Empty for no limit. */
const sessionLimit = ref<number | string>("");
const secrets = ref<EmbedSecret[]>([]);

function show(next: Library): void {
  library.value = next;
  name.value = next.name;
  origins.value = next.allowedOrigins.join("\n");
  watermark.value = next.watermarkEnabled;
  strictMode.value = next.strictMode;
  renditions.value = next.renditions;
  sessionLimit.value = next.maxConcurrentSessions ?? "";
  libraries.value = libraries.value.map((entry) => (entry.id === next.id ? next : entry));
}
/** Keeps what someone is typing in the form above. */
function showTheme(next: Library): void {
  if (library.value) {
    library.value = { ...library.value, accentColor: next.accentColor, logoUrl: next.logoUrl };
  }
}
onMounted(() => attempt(async () => show(await api.library.get())));

const save = () =>
  attempt(
    async () =>
      show(
        await api.library.update({
          name: name.value,
          allowedOrigins: origins.value.split(/[\s,]+/).filter(Boolean),
          watermarkEnabled: watermark.value,
          strictMode: strictMode.value,
          renditions: renditions.value,
          maxConcurrentSessions: Number(sessionLimit.value) || null,
        }),
      ),
    "Settings saved",
  );
function toggleRendition(rendition: RenditionName): void {
  const isOn = renditions.value.includes(rendition);
  renditions.value = RENDITIONS.filter((name) =>
    name === rendition ? !isOn : renditions.value.includes(name),
  );
}
const reveal = () =>
  attempt(async () => {
    secrets.value = await api.library.embedSecrets();
  });
const addSecret = () =>
  attempt(async () => {
    await api.library.addEmbedSecret();
    secrets.value = await api.library.embedSecrets();
  }, "Embed secret added");

async function retireSecret(kid: string): Promise<void> {
  const confirmed = await confirmAction({
    title: "Retire this embed secret?",
    text: `Tokens signed with ${kid} stop working at once. Make sure that your site already signs with the other one. This cannot be undone.`,
    action: "Retire secret",
  });
  if (!confirmed) return;
  await attempt(async () => {
    await api.library.retireEmbedSecret(kid);
    secrets.value = await api.library.embedSecrets();
  }, "Embed secret retired");
}

async function remove(): Promise<void> {
  const confirmed = await confirmAction({
    title: `Delete the library "${library.value?.name}"?`,
    text: "Its API keys stop working at once, and its embed secret, collections and playback history are lost. This cannot be undone.",
    action: "Delete library",
  });
  if (!confirmed) return;
  await attempt(async () => {
    await instanceApi.libraries.remove(slug);
    libraries.value = libraries.value.filter((entry) => entry.slug !== slug);
    await router.push("/");
  }, "Library deleted");
}

const backendExample = `import { OpenVodEmbedSigner } from "@open-vod/sdk";

const vod = new OpenVodEmbedSigner({
  playerUrl: process.env.VOD_PLAYER_URL!,
  library: process.env.VOD_LIBRARY!,
  kid: process.env.VOD_EMBED_KID!,
  secret: process.env.VOD_EMBED_SECRET!,
});

// Inside your authenticated lesson handler
const lesson = await getAuthorizedLesson(user.id, lessonId);
if (!lesson) return res.sendStatus(403);

const iframe = await vod.createSignedEmbed(lesson.video_url, {
  viewerId: String(user.id),
  watermark: user.email, // optional
  expiresIn: 3600,
});

res.set("Cache-Control", "private, no-store");
return res.json({ iframe });`;
</script>

<template>
  <h1 class="text-2xl font-semibold">Settings</h1>
  <div v-if="library" class="mt-5 max-w-2xl space-y-6">
    <form @submit.prevent="save">
      <Card>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel for="library-name">Library name</FieldLabel>
              <Input id="library-name" v-model="name" required maxlength="200" />
              <FieldDescription>Embed codes use the short name <code class="font-mono">{{ library.slug }}</code>, which stays the same.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel for="origins">Sites that may embed the player</FieldLabel>
              <Textarea id="origins" v-model="origins" class="min-h-28 font-mono text-xs md:text-xs" :placeholder="EXAMPLE_ORIGIN" />
              <FieldDescription>One address per line, with https:// and without a path. While this is empty, no site can show the player.</FieldDescription>
            </Field>
            <Field orientation="horizontal">
              <Checkbox id="watermark" v-model="watermark" />
              <FieldContent>
                <FieldLabel for="watermark">Show watermarks</FieldLabel>
                <FieldDescription>The text comes from the token of each viewer, such as their email address.</FieldDescription>
              </FieldContent>
            </Field>
            <Field orientation="horizontal">
              <Checkbox id="strict-mode" v-model="strictMode" />
              <FieldContent>
                <FieldLabel for="strict-mode">Strict mode</FieldLabel>
                <FieldDescription>Keys only work in this player, so common download tools fail. iPhones and iPads need iOS 17.1 or newer, and lose AirPlay. Applies to players opened from now on.</FieldDescription>
              </FieldContent>
            </Field>
            <Field>
              <FieldLabel for="session-limit">Players one viewer may have open at a time</FieldLabel>
              <div><Input id="session-limit" v-model="sessionLimit" class="w-32" type="number" min="1" max="1000" placeholder="No limit" /></div>
              <FieldDescription>Stops people from sharing an account. Leave it empty for no limit.</FieldDescription>
            </Field>
            <FieldSet class="gap-3">
              <FieldLegend variant="label">Qualities</FieldLegend>
              <div class="flex flex-wrap gap-x-5 gap-y-2">
                <Field v-for="rendition in RENDITIONS" :key="rendition" orientation="horizontal" class="w-auto">
                  <Checkbox :id="`rendition-${rendition}`" :model-value="renditions.includes(rendition)" @update:model-value="toggleRendition(rendition)" />
                  <FieldLabel :for="`rendition-${rendition}`" class="font-normal">{{ rendition }}</FieldLabel>
                </Field>
              </div>
              <FieldDescription>For new uploads. A video is never made larger than its source.</FieldDescription>
            </FieldSet>
          </FieldGroup>
        </CardContent>
        <CardFooter><Button type="submit" :disabled="renditions.length === 0">Save</Button></CardFooter>
      </Card>
    </form>
    <PlayerThemePanel :library="library" @changed="showTheme" />

    <Card>
      <CardHeader>
        <CardTitle>Embed secret</CardTitle>
        <CardDescription>Your server signs embed tokens with it. Whoever has it can watch every video, so never send it to a browser.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup v-if="secrets.length > 0">
          <div v-for="(secret, index) in secrets" :key="secret.kid" class="space-y-4" data-testid="embed-secret">
            <p v-if="secrets.length > 1" class="flex items-center justify-between text-sm font-medium">
              {{ index === 0 ? "Old secret" : "New secret" }}
              <Button variant="outline" size="sm" :aria-label="`Retire ${secret.kid}`" @click="retireSecret(secret.kid)">Retire</Button>
            </p>
            <Field><FieldTitle>Key ID (kid)</FieldTitle><SecretValue :value="secret.kid" label="Key ID" /></Field>
            <Field><FieldTitle>Secret</FieldTitle><SecretValue :value="secret.secret" label="Embed secret" /></Field>
          </div>
          <Field><FieldTitle>Library</FieldTitle><SecretValue :value="library.slug" label="Library" /></Field>
          <Field v-if="secrets.length === 1">
            <div><Button variant="outline" @click="addSecret">Add a new secret</Button></div>
            <FieldDescription>To replace this one without a pause: add a new one, move your site to it, then retire the old one. Both work until then.</FieldDescription>
          </Field>
        </FieldGroup>
        <Button v-else variant="outline" @click="reveal">Show secret</Button>
        <details class="mt-6 border-t pt-4 text-sm">
          <summary class="cursor-pointer font-medium">Backend integration (Node.js / TypeScript)</summary>
          <ol class="mt-3 list-decimal space-y-3 pl-5">
            <li>Add your site's origin to the allowed sites above and save. On the video page, click
              <strong>Copy embed URL</strong> and store that URL in <code>lesson.video_url</code>.</li>
            <li>Choose <strong>Show secret</strong> above. Set these environment variables on your server.
              Use the part before <code>/embed/</code> in the copied URL as the player URL.
              <pre class="mt-2 overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>VOD_PLAYER_URL=https://player.example.com
VOD_LIBRARY={{ library.slug }}
VOD_EMBED_KID=&lt;Key ID&gt;
VOD_EMBED_SECRET=&lt;Secret&gt;</code></pre>
            </li>
            <li>Use the workspace package <code>@open-vod/sdk</code>. For an external backend, build and pack
              it in <code>packages/sdk-js</code> with <code>pnpm build &amp;&amp; pnpm pack</code>, then install
              the resulting .tgz file in your backend.</li>
            <li>Create the signer once. In your route, use the authenticated user and implement
              <code>getAuthorizedLesson</code> to return the stored lesson only if the viewer has access.</li>
          </ol>
          <Button class="mt-3" variant="outline" size="sm" @click="copyText(backendExample, 'Backend example')">Copy backend example</Button>
          <pre class="mt-2 overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>{{ backendExample }}</code></pre>
          <p class="mt-3 text-muted-foreground">Render the returned iframe on your lesson page. Generate a fresh iframe for each request.
            The example token lasts one hour. For longer playback, use the embed SDK's
            <code>refreshToken</code> callback to fetch a fresh token from your server.</p>
        </details>
      </CardContent>
    </Card>

    <WebhookPanel />

    <Card v-if="libraries.length > 1">
      <CardHeader>
        <CardTitle>Delete this library</CardTitle>
        <CardDescription>Possible once it has no videos and the files of its deleted videos are gone from storage.</CardDescription>
      </CardHeader>
      <CardFooter><Button variant="outline" @click="remove">Delete library</Button></CardFooter>
    </Card>
  </div>
</template>
