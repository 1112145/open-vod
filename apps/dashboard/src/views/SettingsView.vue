<script setup lang="ts">
import type { EmbedSecret, Library } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt, copyText } from "@/lib/feedback";

const library = ref<Library | null>(null);
const name = ref("");
const origins = ref("");
const watermark = ref(true);
const secret = ref<EmbedSecret | null>(null);

function show(next: Library): void {
  library.value = next;
  name.value = next.name;
  origins.value = next.allowedOrigins.join("\n");
  watermark.value = next.watermarkEnabled;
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
        }),
      ),
    "Settings saved",
  );
const reveal = () =>
  attempt(async () => {
    secret.value = await api.library.embedSecret();
  });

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
    <form class="panel space-y-5 p-5" @submit.prevent="save">
      <div><label class="label" for="library-name">Library name</label><input id="library-name" v-model="name" class="field" required maxlength="200" /></div>
      <div>
        <label class="label" for="origins">Sites that may embed the player</label>
        <textarea id="origins" v-model="origins" class="field !h-28 py-2 font-mono text-xs" placeholder="https://learn.example.com" />
        <p class="hint">One address per line, with https:// and without a path. While this is empty, no site can show the player.</p>
      </div>
      <label class="flex items-start gap-2 text-sm">
        <input v-model="watermark" type="checkbox" class="mt-0.5 size-4" />
        <span><span class="font-medium">Show watermarks</span><span class="hint !mt-0.5 block">The text comes from the token of each viewer, such as their email address.</span></span>
      </label>
      <Button type="submit">Save</Button>
    </form>

    <section class="panel p-5">
      <h2 class="font-medium">Embed secret</h2>
      <p class="hint !mt-1">
        Your server signs embed tokens with it. Whoever has it can watch every video, so never send it to a browser.
      </p>
      <div v-if="secret" class="mt-4 space-y-3">
        <div><p class="label">Key ID (kid)</p><SecretValue :value="secret.kid" label="Key ID" /></div>
        <div><p class="label">Secret</p><SecretValue :value="secret.secret" label="Embed secret" /></div>
        <div><p class="label">Library</p><SecretValue :value="library.slug" label="Library" /></div>
      </div>
      <Button v-else class="mt-3" variant="outline" @click="reveal">Show secret</Button>
      <details class="mt-5 border-t pt-4 text-sm">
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
        <p class="hint">Render the returned iframe on your lesson page. Generate a fresh iframe for each request.
          The example token lasts one hour. For longer playback, use the embed SDK's
          <code>refreshToken</code> callback to fetch a fresh token from your server.</p>
      </details>
    </section>
  </div>
</template>
