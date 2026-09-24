import { writeSkills } from "@crustjs/skills";
import { app } from "./cli.ts";

const files = await writeSkills({ app, outDir: ".crust/artifacts/skills", version: "0.0.0" });
console.log(JSON.stringify(files));
