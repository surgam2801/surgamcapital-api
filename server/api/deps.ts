import type { ApiConfig } from "./config";
import type { Db } from "./db";
import type { Providers } from "./providers/types";

/** Everything a service needs, passed in so tests can replace the clock, database and providers. */
export type Deps = { config: ApiConfig; db: Db; providers: Providers; now: () => Date };
