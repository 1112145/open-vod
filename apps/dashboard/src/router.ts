import { createRouter, createWebHistory } from "vue-router";
import { watch } from "vue";
import { whenSignedOut } from "./lib/api";
import { toastError } from "./lib/feedback";
import { language, type Message, t } from "./lib/i18n";
import {
  libraries,
  libraryPath,
  loadLibraries,
  preferredLibrary,
  rememberLibrary,
} from "./lib/library";
import { isOwner, loadSession, ownsLibrary, user } from "./lib/session";

declare module "vue-router" {
  interface RouteMeta {
    /** Reachable without an account. */
    public?: boolean;
    /** Of the library in the address, or else of the instance. */
    ownerOnly?: boolean;
    title: Message;
  }
}

const linkPage = () => import("./views/LinkView.vue");

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: "/sign-in",
      component: () => import("./views/SignInView.vue"),
      meta: { public: true, title: "Sign in" },
    },
    { path: "/accept-invitation", component: linkPage, meta: { public: true, title: "Invitation" } },
    { path: "/reset-password", component: linkPage, meta: { public: true, title: "New password" } },
    { path: "/one-time-sign-in", component: linkPage, meta: { public: true, title: "Sign in" } },
    {
      path: "/libraries/:library/videos",
      component: () => import("./views/VideosView.vue"),
      props: ({ query: { collection, q, status, view } }) => ({
        // Older addresses say "none" for the top level.
        collection: typeof collection === "string" && collection !== "none" ? collection : null,
        q: typeof q === "string" ? q : "",
        status: typeof status === "string" ? status : "",
        all: view === "all",
      }),
      meta: { title: "Videos" },
    },
    {
      path: "/libraries/:library/videos/:id",
      component: () => import("./views/VideoView.vue"),
      props: (to) => ({ id: to.params.id }),
      meta: { title: "Video" },
    },
    {
      path: "/libraries/:library/analytics",
      component: () => import("./views/AnalyticsView.vue"),
      meta: { title: "Analytics" },
    },
    {
      path: "/libraries/:library/api-keys",
      component: () => import("./views/ApiKeysView.vue"),
      meta: { ownerOnly: true, title: "API keys" },
    },
    {
      path: "/libraries/:library/settings",
      component: () => import("./views/SettingsView.vue"),
      meta: { ownerOnly: true, title: "Settings" },
    },
    {
      path: "/users",
      component: () => import("./views/UsersView.vue"),
      meta: { ownerOnly: true, title: "Users" },
    },
    {
      path: "/audit-log",
      component: () => import("./views/AuditLogView.vue"),
      meta: { ownerOnly: true, title: "Audit log" },
    },
    {
      path: "/account",
      component: () => import("./views/AccountView.vue"),
      meta: { title: "Your account" },
    },
    {
      // Everything else leads into a library. Its pages also have addresses without one, such as
      // "/videos/…", for links that work in any library.
      path: "/:path(.*)*",
      component: { render: () => null },
      meta: { title: "Videos" },
      beforeEnter: (to) => {
        const isPage = /^\/(videos|analytics|api-keys|settings)(\/|$)/.test(to.path);
        const library = preferredLibrary();
        // The page about the account says why there is nothing to see.
        if (library === undefined) return "/account";
        return libraryPath(library, isPage ? to.fullPath.slice(1) : "videos");
      },
    },
  ],
});

router.beforeEach(async (to) => {
  if (to.meta.public) return true;
  await loadSession().catch(() => undefined);
  if (!user.value) return { path: "/sign-in", query: { returnTo: to.fullPath } };
  if (libraries.value.length === 0) await loadLibraries();
  const { library } = to.params;
  // Only for tidiness: the API refuses these requests anyway.
  const isAllowed = typeof library === "string" ? ownsLibrary(library) : isOwner.value;
  if (to.meta.ownerOnly && !isAllowed) return "/";
  if (library !== undefined && !libraries.value.some(({ slug }) => slug === library)) {
    toastError(t('There is no library "{name}"', { name: String(library) }));
    return "/";
  }
  return true;
});
const showTitle = (title: Message): void => void (document.title = `${t(title)} · open-vod`);
watch(language, () => showTitle(router.currentRoute.value.meta.title));
router.afterEach((to) => {
  showTitle(to.meta.title);
  if (typeof to.params.library === "string") rememberLibrary(to.params.library);
});
router.onError(toastError);

whenSignedOut(() => {
  user.value = null;
  libraries.value = [];
  const { fullPath, meta } = router.currentRoute.value;
  if (!meta.public) void router.push({ path: "/sign-in", query: { returnTo: fullPath } });
});
