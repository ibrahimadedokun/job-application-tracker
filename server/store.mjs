import { createHash, randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  DeleteCommand,
  QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export function createStore({
  table = process.env.TABLE_NAME,
  directory = process.env.DATA_DIR || ".local/data",
  database = client,
} = {}) {
  const key = (user, id) =>
    id === "profile"
      ? { pk: `PROFILE#${user}`, sk: "PROFILE" }
      : id === "account"
        ? { pk: `ACCOUNT#${user}`, sk: "ACCOUNT" }
        : { pk: `USER#${user}`, sk: `JOB#${id}` };
  const file = (user, id) =>
    path.join(
      directory,
      encodeURIComponent(user),
      id === "profile" || id === "account"
        ? path.join(id, "details.json")
        : `${id}.json`,
    );
  const strip = (item) => {
    if (!item) return null;
    const { pk, sk, ...data } = item;
    return data;
  };
  return {
    async *accounts() {
      let cursor;
      do {
        const page = await database.send(
          new ScanCommand({
            TableName: table,
            FilterExpression: "sk = :kind",
            ExpressionAttributeValues: { ":kind": "ACCOUNT" },
            ExclusiveStartKey: cursor,
          }),
        );
        for (const record of page.Items || []) yield strip(record);
        cursor = page.LastEvaluatedKey;
      } while (cursor);
    },
    async reconcile(isClosed) {
      let cursor;
      do {
        const page = await database.send(
          new ScanCommand({
            TableName: table,
            ProjectionExpression: "pk, sk",
            ConsistentRead: true,
            ExclusiveStartKey: cursor,
          }),
        );
        for (const { pk, sk } of page.Items || []) {
          if (!pk.startsWith("USER#") && !pk.startsWith("PROFILE#")) continue;
          const hash = createHash("sha256")
            .update(pk.slice(pk.indexOf("#") + 1))
            .digest("hex");
          if (await isClosed(hash))
            await database.send(
              new DeleteCommand({ TableName: table, Key: { pk, sk } }),
            );
        }
        cursor = page.LastEvaluatedKey;
      } while (cursor);
    },
    async purge(user) {
      if (!table) {
        const { rm } = await import("node:fs/promises");
        for (const job of await this.list(user))
          await this.remove(user, job.id);
        await rm(file(user, "profile"), { force: true });
        return;
      }
      let cursor;
      do {
        const result = await database.send(
          new QueryCommand({
            TableName: table,
            KeyConditionExpression: "pk = :pk",
            ExpressionAttributeValues: { ":pk": `USER#${user}` },
            ProjectionExpression: "pk, sk",
            ExclusiveStartKey: cursor,
            ConsistentRead: true,
          }),
        );
        for (const { pk, sk } of result.Items || [])
          await database.send(
            new DeleteCommand({ TableName: table, Key: { pk, sk } }),
          );
        cursor = result.LastEvaluatedKey;
      } while (cursor);
      await this.remove(user, "profile");
      if ((await this.list(user)).length || (await this.get(user, "profile")))
        throw new Error("Workspace erasure verification found active data.");
    },
    async list(user) {
      if (table) {
        let items = [],
          cursor;
        do {
          const r = await database.send(
            new QueryCommand({
              TableName: table,
              KeyConditionExpression: "pk = :pk",
              ExpressionAttributeValues: { ":pk": `USER#${user}` },
              ExclusiveStartKey: cursor,
              ConsistentRead: true,
            }),
          );
          items.push(...(r.Items || []).map(strip));
          cursor = r.LastEvaluatedKey;
        } while (cursor);
        return items;
      }
      const { readdir } = await import("node:fs/promises");
      try {
        return await Promise.all(
          (await readdir(path.join(directory, encodeURIComponent(user))))
            .filter((f) => f.endsWith(".json"))
            .map(async (f) =>
              JSON.parse(
                await readFile(
                  path.join(directory, encodeURIComponent(user), f),
                  "utf8",
                ),
              ),
            ),
        );
      } catch (e) {
        if (e.code === "ENOENT") return [];
        throw e;
      }
    },
    async get(user, id) {
      if (table)
        return strip(
          (
            await database.send(
              new GetCommand({
                TableName: table,
                Key: key(user, id),
                ConsistentRead: true,
              }),
            )
          ).Item,
        );
      try {
        return JSON.parse(await readFile(file(user, id), "utf8"));
      } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    async put(user, job, expected) {
      if (Buffer.byteLength(JSON.stringify(job)) > 350000)
        throw Object.assign(
          new Error(
            "Application storage limit reached. Export your records before deleting old data.",
          ),
          { status: 400 },
        );
      if (table) {
        await database.send(
          new PutCommand({
            TableName: table,
            Item: { ...key(user, job.id), ...job },
            ConditionExpression: expected
              ? "revision = :expected"
              : "attribute_not_exists(pk)",
            ...(expected
              ? { ExpressionAttributeValues: { ":expected": expected } }
              : {}),
          }),
        );
        return;
      }
      await mkdir(path.dirname(file(user, job.id)), {
        recursive: true,
        mode: 0o700,
      });
      const tmp = file(user, job.id) + "." + randomUUID() + ".tmp";
      await writeFile(tmp, JSON.stringify(job), { mode: 0o600 });
      await rename(tmp, file(user, job.id));
    },
    async remove(user, id) {
      if (table)
        await database.send(
          new DeleteCommand({ TableName: table, Key: key(user, id) }),
        );
      else {
        const { rm } = await import("node:fs/promises");
        await rm(file(user, id), { force: true });
      }
    },
  };
}
