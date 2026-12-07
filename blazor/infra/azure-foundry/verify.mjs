import { verifyPackage } from "../azure/verify.mjs";
import { artifacts } from "./package.mjs";
await verifyPackage(artifacts);
