// Vercel Function entry: every path is rewritten here (see vercel.json).
import { depsFromEnv, handle, type Deps } from "../src/app.js";

let deps: Deps | null = null;
const run = (req: Request) => handle((deps ??= depsFromEnv()), req);

export const GET = run;
export const POST = run;
export const OPTIONS = run;
export const DELETE = run;
