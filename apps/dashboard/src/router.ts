import { createRouter, createWebHistory } from "vue-router";
import { whenSignedOut } from "./lib/api";
import { isOwner, loadSession, user } from "./lib/session";

declare module "vue-router" {
  interface RouteMeta {
    /** Reachable without an account. */
    public?: boolean;
    ownerOnly?: boolean;
    title: string;
  }
}

const linkPage = () => import("./views/LinkView.vue");

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", redirect: "/videos" },
    {
      path: "/sign-in",
      component: () => import("./views/SignInView.vue"),
      meta: { public: true, title: "Sign in" },
    },
    { path: "/accept-invitation", component: linkPage, meta: { public: true, title: "Invitation" } },
    { path: "/reset-password", component: linkPage, meta: { public: true, title: "New password" } },
    { path: "/one-time-sign-in", component: linkPage, meta: { public: true, title: "Sign in" } },
    {
      path: "/videos",
      component: () => import("./views/VideosView.vue"),
      meta: { title: "Videos" },
    },
    {
      path: "/videos/:id",
      component: () => import("./views/VideoView.vue"),
      props: true,
      meta: { title: "Video" },
    },
    {
      path: "/users",
      component: () => import("./views/UsersView.vue"),
      meta: { ownerOnly: true, title: "Users" },
    },
    {
      path: "/api-keys",
      component: () => import("./views/ApiKeysView.vue"),
      meta: { ownerOnly: true, title: "API keys" },
    },
    {
      path: "/settings",
      component: () => import("./views/SettingsView.vue"),
      meta: { ownerOnly: true, title: "Settings" },
    },
    {
      path: "/account",
      component: () => import("./views/AccountView.vue"),
      meta: { title: "Your account" },
    },
    { path: "/:path(.*)*", redirect: "/videos" },
  ],
});

router.beforeEach(async (to) => {
  if (to.meta.public) return true;
  await loadSession().catch(() => undefined);
  if (!user.value) return { path: "/sign-in", query: { returnTo: to.fullPath } };
  // Only for tidiness: the API refuses these requests anyway.
  if (to.meta.ownerOnly && !isOwner.value) return "/videos";
  return true;
});
router.afterEach((to) => {
  document.title = `${to.meta.title} · open-vod`;
});

whenSignedOut(() => {
  user.value = null;
  const { fullPath, meta } = router.currentRoute.value;
  if (!meta.public) void router.push({ path: "/sign-in", query: { returnTo: fullPath } });
});
