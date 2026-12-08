import { readFile } from "node:fs/promises";
import { inspect } from "./assets";
try {
  const value = await inspect(await readFile(process.argv[2]!), process.argv[3]!);
  process.send?.({ ok: true, value });
} catch (error) { process.send?.({ ok: false, error: String(error) }); }
