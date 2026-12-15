// passkeySupport checks the native JSON interface before offering any passkey action.
export function passkeySupport() {
  const credential = window.PublicKeyCredential;
  return !!(
    window.isSecureContext &&
    window.navigator.credentials?.create &&
    window.navigator.credentials?.get &&
    credential?.parseCreationOptionsFromJSON &&
    credential?.parseRequestOptionsFromJSON &&
    credential.prototype?.toJSON
  );
}

// passkeyRequest keeps credentials out of debug logging and refuses redirects or cross-origin requests.
export async function passkeyRequest(vm, method, path, data) {
  const { signal } = vm.request;
  const headers = { Accept: "application/json" };
  if (data) {
    headers["Content-Type"] = "application/json";
  }
  if (path.startsWith("account") || path.startsWith("register/")) {
    headers["X-Auth-Token"] = vm.$session.getAuthToken();
  }
  const response = await fetch(vm.$config.apiUri + "/passkeys/" + path, {
    method: method.toUpperCase(),
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    body: data === undefined ? undefined : JSON.stringify(data),
    mode: "same-origin",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  if (signal.aborted || !response.ok) {
    const error = new Error("Passkey request failed");
    error.status = response.status;
    throw error;
  }
  return { status: response.status, data: await response.json() };
}

// usePasskey keeps private keys inside the device's authenticator and forwards the public response.
export async function usePasskey(vm, registration = null) {
  const { signal } = vm.request;
  const stage = registration ? "register" : "login";
  const { data } = await passkeyRequest(vm, "post", stage + "/begin", registration || {});
  const credential = registration
    ? await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(data.publicKey), signal })
    : await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(data.publicKey), signal });
  if (!credential || signal.aborted) {
    throw new Error("Passkey canceled");
  }
  return passkeyRequest(vm, "post", stage + "/finish", credential.toJSON());
}
