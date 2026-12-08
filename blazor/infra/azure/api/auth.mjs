import { createRemoteJWKSet, decodeJwt, jwtVerify } from "jose";

export function createAuthenticate({
  tenantId = process.env.ENTRA_TENANT_ID,
  clientId = process.env.ENTRA_CLIENT_ID,
  keySet,
  host = "login.microsoftonline.com",
} = {}) {
  if (
    ![tenantId, clientId].every((value) => /^[0-9a-f-]{36}$/i.test(value || ""))
  )
    throw new Error("Set ENTRA_TENANT_ID and ENTRA_CLIENT_ID to valid IDs.");
  if (
    host !== "login.microsoftonline.com" &&
    !/^[a-z0-9][a-z0-9-]*\.ciamlogin\.com$/.test(host)
  )
    throw new Error("Invalid Entra authority host.");
  // External ID discovery uses the tenant UUID as the token issuer's subdomain.
  const issuerHost =
    host === "login.microsoftonline.com" ? host : `${tenantId}.ciamlogin.com`;
  const issuer = `https://${issuerHost}/${tenantId}/v2.0`;
  const keys =
    keySet ||
    createRemoteJWKSet(
      new URL(`https://${host}/${tenantId}/discovery/v2.0/keys`),
    );
  return async (authorization, { details = false, proof } = {}) => {
    const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return null;
    try {
      if (decodeJwt(token).iss !== issuer) return null;
      const { payload } = await jwtVerify(token, keys, {
        issuer,
        audience: clientId,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "oid", "tid", "scp", "azp"],
      });
      if (
        payload.tid !== tenantId ||
        payload.azp !== clientId ||
        !payload.scp.split(" ").includes("access_as_user") ||
        typeof payload.oid !== "string"
      )
        return null;
      const user = `${payload.tid}:${payload.oid}`;
      if (!details) return user;
      if (!proof) return { user, authTime: payload.auth_time };
      try {
        const { payload: signIn } = await jwtVerify(proof, keys, {
          issuer,
          audience: clientId,
          algorithms: ["RS256"],
          requiredClaims: ["exp", "iat", "tid", "oid", "auth_time"],
        });
        if (signIn.tid === payload.tid && signIn.oid === payload.oid)
          return { user, authTime: signIn.auth_time };
      } catch {
        // An invalid proof grants no additional privileges.
      }
      return { user };
    } catch {
      return null;
    }
  };
}

export function createWorkspaceAuthenticate({ directory, external } = {}) {
  const verifyDirectory = createAuthenticate(directory);
  if (!external?.host && !external?.tenantId && !external?.clientId)
    return verifyDirectory;
  if (
    !external.host?.endsWith(".ciamlogin.com") ||
    !external.tenantId ||
    !external.clientId ||
    external.tenantId.toLowerCase() ===
      (directory?.tenantId || process.env.ENTRA_TENANT_ID)?.toLowerCase()
  )
    throw new Error("Configure a separate External ID tenant and application.");
  const verifyExternal = createAuthenticate(external);
  return async (authorization, options) =>
    (await verifyDirectory(authorization, options)) ||
    verifyExternal(authorization, options);
}
