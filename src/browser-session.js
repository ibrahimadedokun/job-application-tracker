const idleTimeout = 20 * 60 * 1000;
const activityEvents = [
  "keydown",
  "click",
  "pointerdown",
  "pointermove",
  "touchmove",
  "wheel",
];
export const sessionExpiredMessage =
  "Your session has expired. Sign in again to continue.";

export function signInScope(config) {
  const scope = config.scope || "openid email profile";
  if (config.provider !== "azure") return scope;
  return [...new Set([...scope.trim().split(/\s+/), "offline_access"])].join(
    " ",
  );
}

export function createBrowserSession(manager, onExpired) {
  const { authority, client_id } = manager.settings;
  const activityKey = `folio.lastActivity:${authority}:${client_id}`;
  let active = false;
  let lastActivity;
  let idleTimer;
  let renewal;

  function dispose() {
    clearTimeout(idleTimer);
    for (const event of activityEvents)
      window.removeEventListener(event, recordActivity, true);
    document.removeEventListener("visibilitychange", checkIdle);
    window.removeEventListener("pageshow", checkIdle);
  }

  function end() {
    active = false;
    dispose();
    sessionStorage.removeItem(activityKey);
  }

  async function expire() {
    if (!active) return;
    end();
    await manager.removeUser();
    onExpired();
  }

  function checkIdle() {
    if (!active) return false;
    if (Date.now() - lastActivity < idleTimeout) return true;
    void expire();
    return false;
  }

  function recordActivity(event) {
    if (!event.isTrusted || !checkIdle()) return;
    lastActivity = Date.now();
    sessionStorage.setItem(activityKey, String(lastActivity));
  }

  function scheduleIdleCheck() {
    if (checkIdle())
      idleTimer = setTimeout(
        scheduleIdleCheck,
        lastActivity + idleTimeout - Date.now(),
      );
  }

  async function restore(freshSignIn) {
    const user = await manager.getUser();
    if (!user) return false;
    const savedActivity = Number(sessionStorage.getItem(activityKey));
    lastActivity = (!freshSignIn && savedActivity) || Date.now();
    sessionStorage.setItem(activityKey, String(lastActivity));
    active = true;
    if (
      Date.now() - lastActivity >= idleTimeout ||
      (user.expired && !user.refresh_token)
    ) {
      await expire();
      return false;
    }
    for (const event of activityEvents)
      window.addEventListener(event, recordActivity, {
        capture: true,
        passive: true,
      });
    document.addEventListener("visibilitychange", checkIdle);
    window.addEventListener("pageshow", checkIdle);
    scheduleIdleCheck();
    return true;
  }

  function requireActive() {
    if (!checkIdle()) throw new Error(sessionExpiredMessage);
  }

  async function renew() {
    let user;
    try {
      user = await manager.signinSilent({ silentRequestTimeoutInSeconds: 15 });
    } catch (error) {
      requireActive();
      if (
        [
          "invalid_grant",
          "login_required",
          "interaction_required",
          "consent_required",
        ].includes(error.error)
      ) {
        await expire();
        throw new Error(sessionExpiredMessage);
      }
      throw new Error("Could not renew your session. Try again.");
    }
    if (!checkIdle()) {
      // The OIDC client stores refreshed credentials before resolving.
      await manager.removeUser();
      throw new Error(sessionExpiredMessage);
    }
    if (user && !user.expired) return user;
    await expire();
    throw new Error(sessionExpiredMessage);
  }

  async function getUser() {
    requireActive();
    const user = await manager.getUser();
    requireActive();
    if (user && !user.expired) return user;
    if (!user?.refresh_token) {
      await expire();
      throw new Error(sessionExpiredMessage);
    }
    renewal ??= renew().finally(() => {
      renewal = undefined;
    });
    return renewal;
  }

  return { restore, getUser, requireActive, expire, end, dispose };
}
