import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DefaultAzureCredential } from "@azure/identity";

const exec = promisify(execFile);
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function createIdentityRevoker(env = process.env) {
  if (env.ACCOUNT_BACKEND === "aws") {
    const pool = env.ACCOUNT_COGNITO_POOL_ID;
    if (!/^[a-z0-9-]+_[a-zA-Z0-9]+$/.test(pool || ""))
      throw new Error("Set the deployment's Cognito user pool ID.");
    return async (owner) => {
      if (!guid.test(owner)) throw new Error("Invalid Cognito subject.");
      const { stdout } = await exec(
        "aws",
        [
          "cognito-idp",
          "list-users",
          "--user-pool-id",
          pool,
          "--filter",
          `sub = "${owner}"`,
          "--output",
          "json",
        ],
        { timeout: 30000 },
      );
      const users = JSON.parse(stdout).Users;
      if (!Array.isArray(users) || users.length > 1)
        throw new Error("Unexpected Cognito subject lookup result.");
      if (!users.length) return;
      if (
        !users[0].Attributes.some(
          ({ Name, Value }) => Name === "sub" && Value === owner,
        )
      )
        throw new Error("Cognito returned an unrelated subject.");
      try {
        await exec(
          "aws",
          [
            "cognito-idp",
            "admin-delete-user",
            "--user-pool-id",
            pool,
            "--username",
            users[0].Username,
          ],
          { timeout: 30000 },
        );
      } catch (error) {
        if (!error.stderr?.includes("UserNotFoundException")) throw error;
      }
    };
  }

  const servicePrincipal = env.ACCOUNT_ENTRA_SERVICE_PRINCIPAL_ID;
  const tenant = env.ACCOUNT_ENTRA_TENANT_ID;
  if (!guid.test(servicePrincipal || "") || !guid.test(tenant || ""))
    throw new Error("Set the Folio service principal object ID and tenant ID.");
  const credentials = new DefaultAzureCredential();
  const endpoint = `https://graph.microsoft.com/v1.0/servicePrincipals/${servicePrincipal}/appRoleAssignedTo`;
  return async (owner) => {
    const [ownerTenant, object, extra] = owner.split(":");
    if (
      ownerTenant !== tenant ||
      !guid.test(object || "") ||
      extra !== undefined
    )
      throw new Error("Invalid or unrelated Entra owner.");
    const { token } = await credentials.getToken(
      "https://graph.microsoft.com/.default",
      { tenantId: tenant },
    );
    const request = (url, method) =>
      fetch(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        headers: { authorization: `Bearer ${token}` },
      });
    const filter = new URLSearchParams({ $filter: `principalId eq ${object}` });
    let next = endpoint + "?" + filter;
    const assignments = [];
    while (next) {
      if (next.split("?")[0] !== endpoint)
        throw new Error("Unexpected Microsoft Graph pagination URL.");
      const response = await request(next, "GET");
      if (!response.ok)
        throw new Error("Microsoft Graph assignment query failed.");
      const page = await response.json();
      assignments.push(
        ...page.value.filter(
          (assignment) =>
            assignment.principalType === "User" &&
            assignment.principalId === object,
        ),
      );
      next = page["@odata.nextLink"];
    }
    for (const { id } of assignments) {
      const response = await request(
        endpoint + "/" + encodeURIComponent(id),
        "DELETE",
      );
      if (!response.ok && response.status !== 404)
        throw new Error("Microsoft Graph assignment removal failed.");
    }
  };
}
