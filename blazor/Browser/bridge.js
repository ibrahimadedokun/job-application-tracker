import { mountBilling } from "../../src/billing-panel.js";
import { UserManager, WebStorageStateStore } from "oidc-client-ts";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/dm-sans/latin-700.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-700.css";
import "@fontsource/manrope/latin-800.css";
import {
  createBrowserSession,
  signInScope,
} from "../../src/browser-session.js";

let config = {},
  manager,
  session,
  dialogCleanup,
  billingCleanup;
const identityKey = "folio.identity";
export async function initialize(receiver) {
  const response = await fetch("/config.json", { cache: "no-store" });
  if (!response.ok) throw new Error("Workspace configuration is unavailable.");
  config = await response.json();
  if (config.local) return { config, signed: true };
  selectIdentity(
    config.externalIdentity &&
      sessionStorage.getItem(identityKey) === "external",
    receiver,
  );
  const parameters = new URLSearchParams(location.search);
  const freshSignIn = parameters.has("code") || parameters.has("error");
  if (freshSignIn) {
    try {
      await manager.signinRedirectCallback();
    } finally {
      history.replaceState({}, "", location.pathname);
    }
  }
  return { config, signed: await session.restore(freshSignIn) };
}
let workspaceReceiver;
function selectIdentity(external, receiver = workspaceReceiver) {
  workspaceReceiver = receiver;
  session?.dispose();
  const identity = external ? config.externalIdentity : config;
  manager = new UserManager({
    authority: identity.authority,
    client_id: identity.clientId,
    redirect_uri: location.origin + "/",
    post_logout_redirect_uri: location.origin + "/",
    response_type: "code",
    scope: signInScope({ ...identity, provider: config.provider }),
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: false,
  });
  session = createBrowserSession(manager, () =>
    receiver.invokeMethodAsync("SessionExpired"),
  );
}
export async function request(path, method = "GET", body = null) {
  const user = await session?.getUser();
  const response = await fetch((config.apiUrl || "") + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(user ? { Authorization: `Bearer ${user.access_token}` } : {}),
      ...(path === "/api/account/closure" &&
      config.provider === "azure" &&
      user?.id_token
        ? { "X-Folio-Sign-In-Proof": user.id_token }
        : {}),
    },
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    session?.requireActive();
    if (response.status === 401) await session?.expire();
    throw new Error(failure.error || "Request failed.");
  }
  const data = response.status === 204 ? null : await response.json();
  session?.requireActive();
  return data;
}
export function signIn(fresh = false, external = false) {
  if (!fresh && config.externalIdentity) {
    sessionStorage.setItem(identityKey, external ? "external" : "directory");
    selectIdentity(external);
  }
  return manager.signinRedirect(
    fresh
      ? {
          prompt: "login",
          max_age: 1,
          extraQueryParams:
            config.provider === "azure"
              ? {
                  claims: JSON.stringify({
                    id_token: { auth_time: { essential: true } },
                  }),
                }
              : undefined,
        }
      : undefined,
  );
}
export async function signOut() {
  session.end();
  if (config.provider === "azure") return manager.signoutRedirect();
  await manager.removeUser();
  location.assign(
    `${config.logoutUrl}?client_id=${encodeURIComponent(config.clientId)}&logout_uri=${encodeURIComponent(location.origin + "/")}`,
  );
}
function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function exportData() {
  download(
    "folio-export.json",
    new Blob([JSON.stringify(await request("/api/export"), null, 2)], {
      type: "application/json",
    }),
  );
}
export async function downloadDocument(company, title, text, suffix) {
  const { createDocxBlob } = await import("./docx-output.js");
  const name =
    company
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .trim()
      .slice(0, 80) || "application";
  download(`${name}-${suffix}.docx`, await createDocxBlob(title, text));
}
export async function extractFile(input, maxLength) {
  const file = input.files?.[0];
  if (!file) return null;
  try {
    if (file.size > 10 * 1024 * 1024)
      throw new Error("Choose a document smaller than 10 MB.");
    const extension = file.name.split(".").pop().toLowerCase();
    let text;
    if (extension === "txt" || extension === "md") text = await file.text();
    else if (extension === "docx") {
      const { extractDocxText } = await import("./docx-input.js");
      text = await extractDocxText(await file.arrayBuffer());
    } else if (extension === "pdf") {
      const { extractPdfText } = await import("./pdf-input.js");
      text = await extractPdfText(await file.arrayBuffer());
    } else throw new Error("Choose a .txt, .md, .pdf, or .docx file.");
    text = text.trim();
    if (!text)
      throw new Error(
        extension === "pdf"
          ? "No selectable text was found. Scanned PDFs require OCR, which is not supported."
          : "No text was found in this document.",
      );
    if (text.length > maxLength)
      throw new Error(
        `This document contains more than ${maxLength.toLocaleString()} characters. Shorten it before uploading.`,
      );
    return text;
  } finally {
    input.value = "";
  }
}
export function focusDialog(receiver) {
  dialogCleanup?.();
  const previous = document.activeElement;
  const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
  if (!dialog) return;
  const nodes = () =>
    [
      ...dialog.querySelectorAll(
        'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
      ),
    ].filter((node) => node.offsetParent !== null);
  nodes()[0]?.focus();
  const overflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  const keys = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      receiver.invokeMethodAsync("CloseDialog");
    }
    if (event.key === "Tab") {
      const list = nodes(),
        first = list[0],
        last = list.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  };
  document.addEventListener("keydown", keys);
  dialogCleanup = () => {
    document.removeEventListener("keydown", keys);
    document.body.style.overflow = overflow;
    previous?.focus();
    dialogCleanup = null;
  };
}
export function closeDialog() {
  dialogCleanup?.();
}
export function dispose() {
  closeDialog();
  session?.dispose();
}

export function showBilling(panel) {
  billingCleanup?.();
  billingCleanup = mountBilling(panel, request);
}

export function hideBilling() {
  billingCleanup?.();
  billingCleanup = undefined;
}
