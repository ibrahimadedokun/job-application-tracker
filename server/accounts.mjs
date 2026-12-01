import { createHash, randomUUID } from "node:crypto";

const day = 86400000;
const account = "account";
const conflict = (error) =>
  error.status === 409 || error.name === "ConditionalCheckFailedException";

export function accountLifecycle({
  ledger,
  store,
  now = Date.now,
  drainMs = 180000,
}) {
  const key = (user) => createHash("sha256").update(user).digest("hex");
  const readKey = (hash) => ledger.get(hash, account);
  const read = (user) => readKey(key(user));
  async function update(user, change) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await read(user);
      const next = change(current);
      if (!next) return current;
      try {
        const record = { ...next, id: account, revision: randomUUID() };
        await ledger.put(key(user), record, current?.revision);
        return record;
      } catch (error) {
        if (!conflict(error)) throw error;
      }
    }
    throw Object.assign(new Error("Account changed. Try again."), {
      status: 409,
    });
  }
  const start = (current, user, reason) => ({
    ...current,
    user,
    phase: "closing",
    reason,
    operation: randomUUID(),
    eraseAfter: now() + drainMs,
  });
  return {
    read,
    async access(user) {
      const current = await read(user);
      if (["closing", "erasing", "closed"].includes(current?.phase))
        return false;
      if (current?.phase === "active" && now() - current.lastActive < day)
        return true;
      const next = await update(user, (latest) =>
        ["closing", "erasing", "closed"].includes(latest?.phase)
          ? null
          : {
              user,
              phase: "active",
              hold: latest?.hold ?? false,
              lastActive: now(),
            },
      );
      return next.phase === "active";
    },
    register(user, lastActive) {
      if (!Number.isFinite(lastActive) || lastActive > now())
        throw new Error("Invalid historical activity time.");
      return update(user, (current) =>
        current ? null : { user, phase: "active", lastActive },
      );
    },
    request(user, reason = "requested") {
      return update(user, (current) =>
        ["closing", "erasing", "closed"].includes(current?.phase)
          ? null
          : start(current, user, reason),
      );
    },
    hold(user, value) {
      return update(user, (current) => {
        if (["erasing", "closed"].includes(current?.phase))
          throw new Error("Erasure has already started.");
        return {
          user,
          phase: "active",
          lastActive: now(),
          ...current,
          hold: value,
        };
      });
    },
    async sweep({
      notify,
      revoke,
      inactivityMonths = 0,
      graceDays = 30,
      recoveryDays,
    }) {
      let failures = 0;
      const cutoff = new Date(now());
      cutoff.setUTCDate(1);
      cutoff.setUTCMonth(cutoff.getUTCMonth() - inactivityMonths);
      const month = cutoff.getUTCMonth();
      cutoff.setUTCDate(new Date(now()).getUTCDate());
      if (cutoff.getUTCMonth() !== month) cutoff.setUTCDate(0);
      for await (const entry of ledger.accounts()) {
        try {
          const { user } = entry;
          if (!user || entry.hold) continue;
          if (
            entry.phase === "active" &&
            inactivityMonths &&
            entry.lastActive <= +cutoff
          ) {
            const operation = randomUUID();
            await update(user, (current) =>
              current?.revision === entry.revision
                ? { ...current, phase: "warning", operation }
                : null,
            );
          } else if (
            entry.phase === "warning" &&
            inactivityMonths &&
            !entry.warnUntil
          ) {
            await notify({
              user,
              operation: entry.operation,
              kind: "inactivity-warning",
              graceDays,
            });
            await update(user, (current) =>
              current?.revision === entry.revision
                ? { ...current, warnUntil: now() + graceDays * day }
                : null,
            );
          } else if (
            entry.phase === "warning" &&
            inactivityMonths &&
            entry.warnUntil <= now()
          ) {
            await update(user, (current) =>
              current?.revision === entry.revision
                ? start(current, user, "inactive")
                : null,
            );
          } else if (entry.phase === "closing" && entry.eraseAfter <= now()) {
            await update(user, (current) =>
              current?.revision === entry.revision
                ? { ...current, phase: "erasing" }
                : null,
            );
          } else if (entry.phase === "erasing") {
            let erased = entry;
            if (!entry.erasedAt) {
              await revoke({ user, operation: entry.operation });
              await store.purge(user);
              erased = await update(user, (current) =>
                current?.revision === entry.revision
                  ? { ...current, erasedAt: now() }
                  : null,
              );
            }
            if (
              erased?.phase !== "erasing" ||
              erased.operation !== entry.operation
            )
              continue;
            await notify({
              user,
              operation: entry.operation,
              kind: "closure-completed",
              erasedAt: erased.erasedAt,
              recoveryExpiresAt: erased.erasedAt + recoveryDays * day,
            });
            await update(user, (current) =>
              current?.revision === erased.revision
                ? {
                    phase: "closed",
                    reason: current.reason,
                    operation: current.operation,
                    erasedAt: current.erasedAt,
                  }
                : null,
            );
          }
        } catch {
          failures++;
        }
      }
      return failures;
    },
    async reconcileRestore() {
      await store.reconcile(async (hash) =>
        ["closed", "erasing"].includes((await readKey(hash))?.phase),
      );
    },
  };
}
