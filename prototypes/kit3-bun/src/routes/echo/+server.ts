import { json } from "@sveltejs/kit";
import process from "node:process";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.value !== "number" || !Number.isFinite(body.value)) {
    return json({ error: "Expected a finite number" }, { status: 400 });
  }
  return json({ value: body.value, bun: process.versions.bun ?? null });
};
